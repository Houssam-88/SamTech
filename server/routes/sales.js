const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('./auth');

// إنشاء بيع جديد
router.post('/', authMiddleware, (req, res) => {
    const {
        customer_name, customer_cpf, customer_cep, customer_address, customer_phone,
        frete, payment_method, items, nf_requested, sale_type, credit_installments, credit_final_total,
        client_sale_id,
    } = req.body;

    // Idempotency: a queued offline sale is replayed with the same client_sale_id.
    // If it was already recorded, return the existing sale instead of duplicating it.
    const normalizedClientSaleId = typeof client_sale_id === 'string' && client_sale_id.trim()
        ? client_sale_id.trim()
        : null;
    if (normalizedClientSaleId) {
        const existing = db.prepare('SELECT id FROM sales WHERE client_sale_id = ?').get(normalizedClientSaleId);
        if (existing) return res.json({ success: true, sale_id: existing.id, duplicated: true });
    }
    const invoiceRequested = nf_requested === true || nf_requested === 1 || nf_requested === '1' ||
        nf_requested === 'true' || nf_requested === 'on';
    
    if (!items || items.length === 0) return res.status(400).json({ error: 'السلة فارغة' });
    if (!payment_method) return res.status(400).json({ error: 'payment_method_required' });
    if (!customer_name || !String(customer_name).trim()) {
        return res.status(400).json({ error: 'customer_name_required' });
    }
    const installments = payment_method === 'cartao' ? Number(credit_installments) : 1;
    if (payment_method === 'cartao' && (!Number.isInteger(installments) || installments < 1 || installments > 12)) {
        return res.status(400).json({ error: 'installments_required' });
    }
    
    for (const item of items) {
        const inv = db.prepare(`
            SELECT i.* FROM inventory i
            JOIN products p ON p.id = i.product_id
            WHERE i.product_id = ? AND p.store_id = ? AND p.active = 1
        `).get(item.product_id, req.user.store_id);
        if (!inv || inv.quantity_full < item.quantity) {
            return res.status(400).json({ error: 'insufficient_stock', product_id: item.product_id });
        }

        const requestedPrice = Number(item.unit_price);
        const retailPrice = Number(inv.price_sell) || 0;
        const wholesalePrice = Number(inv.price_wholesale) || retailPrice;
        const minimumPrice = sale_type === 'atacado'
            ? (wholesalePrice > 0 ? wholesalePrice : retailPrice)
            : (retailPrice > 0 ? retailPrice : wholesalePrice);
        if (!Number.isFinite(requestedPrice) || requestedPrice < minimumPrice - 0.001) {
            return res.status(400).json({
                error: 'price_below_minimum',
                product_id: item.product_id,
                minimum_price: minimumPrice
            });
        }
    }
    
    let productsTotal = 0;
    for (const item of items) {
        productsTotal += Math.round(Number(item.unit_price) * Number(item.quantity) * 100) / 100;
    }

    const discountPercent = 0;
    const discountAmount = 0;
    let total = productsTotal + (Number(frete) || 0);
    let creditFinalTotal = null;
    let creditFeeAmount = 0;
    if (payment_method === 'cartao') {
        creditFinalTotal = Number(credit_final_total);
        if (!Number.isFinite(creditFinalTotal) || creditFinalTotal <= total) {
            return res.status(400).json({
                error: 'credit_final_total_required',
                minimum_total: total,
                products_total: productsTotal
            });
        }
        creditFeeAmount = creditFinalTotal - total;
        total = creditFinalTotal;
    }
    
    const createSale = db.transaction(() => {
        const normalizedCpf = String(customer_cpf || '').trim() || null;
        const normalizedPhone = String(customer_phone || '').trim() || null;
        let customer = normalizedCpf
            ? db.prepare('SELECT id FROM customers WHERE store_id = ? AND cpf = ? ORDER BY id LIMIT 1').get(req.user.store_id, normalizedCpf)
            : null;
        if (!customer && normalizedPhone) {
            customer = db.prepare('SELECT id FROM customers WHERE store_id = ? AND phone = ? ORDER BY id LIMIT 1').get(req.user.store_id, normalizedPhone);
        }
        if (!customer && !normalizedCpf && !normalizedPhone) {
            customer = db.prepare('SELECT id FROM customers WHERE store_id = ? AND name = ? COLLATE NOCASE ORDER BY id LIMIT 1')
                .get(req.user.store_id, String(customer_name).trim());
        }
        let customerId;
        if (customer) {
            customerId = customer.id;
            db.prepare(`UPDATE customers SET name = ?, cpf = COALESCE(?, cpf), phone = COALESCE(?, phone),
                cep = COALESCE(?, cep), address = COALESCE(?, address), updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
                .run(String(customer_name).trim(), normalizedCpf, normalizedPhone, customer_cep || null, customer_address || null, customerId);
        } else {
            customerId = db.prepare(`INSERT INTO customers (store_id, name, cpf, phone, cep, address)
                VALUES (?, ?, ?, ?, ?, ?)`).run(req.user.store_id, String(customer_name).trim(), normalizedCpf,
                normalizedPhone, customer_cep || null, customer_address || null).lastInsertRowid;
        }
        const saleResult = db.prepare(`
            INSERT INTO sales (store_id, seller_id, customer_id, customer_name, customer_cpf, customer_cep, customer_address, customer_phone, frete, total, payment_method, nf_requested, nf_status, status, sale_type, credit_installments, credit_fee_notice, credit_final_total, credit_fee_amount, discount_percent, discount_amount, client_sale_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            req.user.store_id, req.user.id, customerId,
            String(customer_name).trim(), normalizedCpf, customer_cep || null, customer_address || null,
            normalizedPhone,
            frete || 0, total, payment_method || null,
            invoiceRequested ? 1 : 0,
            invoiceRequested ? 'pending' : 'none',
            sale_type === 'atacado' ? 'atacado' : 'varejo',
            installments,
            payment_method === 'cartao' ? 1 : 0,
            creditFinalTotal,
            creditFeeAmount,
            discountPercent,
            discountAmount,
            normalizedClientSaleId
        );
        
        const saleId = saleResult.lastInsertRowid;
        db.prepare('UPDATE sales SET order_number = ? WHERE id = ?')
            .run(`ST-${String(saleId).padStart(6, '0')}`, saleId);
        
        for (const item of items) {
            const inv = db.prepare(`
                SELECT i.price_sell, i.price_wholesale
                FROM inventory i
                JOIN products p ON p.id = i.product_id
                WHERE i.product_id = ? AND p.store_id = ?
            `).get(item.product_id, req.user.store_id);
            const retailPrice = Number(inv.price_sell) || 0;
            const wholesalePrice = Number(inv.price_wholesale) || retailPrice;
            const referencePrice = sale_type === 'atacado'
                ? (wholesalePrice > 0 ? wholesalePrice : retailPrice)
                : (retailPrice > 0 ? retailPrice : wholesalePrice);
            const requestedPrice = Number(item.unit_price);
            const itemSubtotal = Math.round(requestedPrice * item.quantity * 100) / 100;

            db.prepare(`
                INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, subtotal, reference_price, discount_percent)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(saleId, item.product_id, item.quantity, requestedPrice, itemSubtotal, referencePrice, 0);
            
            db.prepare(`
                UPDATE inventory SET quantity_full = quantity_full - ?, updated_at = CURRENT_TIMESTAMP
                WHERE product_id = ?
            `).run(item.quantity, item.product_id);
            
            db.prepare(`
                INSERT INTO inventory_movements (product_id, type, quantity, reason)
                VALUES (?, 'out', ?, ?)
            `).run(item.product_id, item.quantity, `بيع #${saleId}`);
        }
        
        return saleId;
    });
    
    try {
        const saleId = createSale();
        req.app.get('io').emit('sale_created', { sale_id: saleId, nf_requested: invoiceRequested });
        res.json({ success: true, sale_id: saleId, total });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'فشل إنشاء البيع' });
    }
});

// جلب مبيعات البائع الحالي
router.get('/my-sales', authMiddleware, (req, res) => {
    const sales = db.prepare(`
        SELECT s.*, COALESCE(SUM(si.quantity), 0) AS total_items
        FROM sales s
        LEFT JOIN sale_items si ON si.sale_id = s.id
        WHERE s.seller_id = ? AND s.store_id = ?
        GROUP BY s.id
        ORDER BY s.created_at DESC
        LIMIT 100
    `).all(req.user.id, req.user.store_id);
    res.json(sales);
});

// تقرير المبيعات
router.get('/report/summary', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    const today = new Date().toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() - 7*24*60*60*1000).toISOString().slice(0, 10);
    const requestedMonth = String(req.query.month || new Date().toISOString().slice(0, 7));
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(requestedMonth)) {
        return res.status(400).json({ error: 'invalid_report_month' });
    }
    const monthStart = `${requestedMonth}-01`;
    const nextMonthDate = new Date(`${monthStart}T00:00:00Z`);
    nextMonthDate.setUTCMonth(nextMonthDate.getUTCMonth() + 1);
    const nextMonth = nextMonthDate.toISOString().slice(0, 10);
    
    const todaySales = db.prepare(`
        SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total
        FROM sales WHERE store_id = ? AND DATE(created_at) = ? AND status != 'cancelled'
    `).get(req.user.store_id, today);
    
    const weekSales = db.prepare(`
        SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total
        FROM sales WHERE store_id = ? AND DATE(created_at) >= ? AND status != 'cancelled'
    `).get(req.user.store_id, weekAgo);
    
    const monthSales = db.prepare(`
        SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total
        FROM sales WHERE store_id = ? AND DATE(created_at) >= ? AND DATE(created_at) < ? AND status != 'cancelled'
    `).get(req.user.store_id, monthStart, nextMonth);
    
    const topProducts = db.prepare(`
        SELECT p.name, SUM(si.quantity) as qty, SUM(si.subtotal) as total
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        JOIN products p ON p.id = si.product_id
        WHERE s.store_id = ? AND DATE(s.created_at) >= ? AND DATE(s.created_at) < ? AND s.status != 'cancelled'
        GROUP BY p.id ORDER BY qty DESC LIMIT 10
    `).all(req.user.store_id, monthStart, nextMonth);

    const dailySales = db.prepare(`
        SELECT DATE(created_at) as date, COUNT(*) as count, COALESCE(SUM(total), 0) as total
        FROM sales
        WHERE store_id = ? AND DATE(created_at) >= ? AND DATE(created_at) < ? AND status != 'cancelled'
        GROUP BY DATE(created_at) ORDER BY DATE(created_at)
    `).all(req.user.store_id, monthStart, nextMonth);

    const cancelledSales = db.prepare(`
        SELECT COUNT(*) as count, COALESCE(SUM(total), 0) as total
        FROM sales WHERE store_id = ? AND DATE(created_at) >= ? AND DATE(created_at) < ? AND status = 'cancelled'
    `).get(req.user.store_id, monthStart, nextMonth);
    const salesByType = db.prepare(`
        SELECT COALESCE(sale_type, 'varejo') as type, COUNT(*) as count, COALESCE(SUM(total), 0) as total
        FROM sales WHERE store_id = ? AND DATE(created_at) >= ? AND DATE(created_at) < ? AND status = 'active'
        GROUP BY sale_type ORDER BY total DESC
    `).all(req.user.store_id, monthStart, nextMonth);
    const salesByPayment = db.prepare(`
        SELECT COALESCE(payment_method, '-') as method, COUNT(*) as count, COALESCE(SUM(total), 0) as total
        FROM sales WHERE store_id = ? AND DATE(created_at) >= ? AND DATE(created_at) < ? AND status = 'active'
        GROUP BY payment_method ORDER BY total DESC
    `).all(req.user.store_id, monthStart, nextMonth);
    const salesBySeller = db.prepare(`
        SELECT u.name, COUNT(*) as count, COALESCE(SUM(s.total), 0) as total
        FROM sales s JOIN users u ON u.id = s.seller_id
        WHERE s.store_id = ? AND DATE(s.created_at) >= ? AND DATE(s.created_at) < ? AND s.status = 'active'
        GROUP BY u.id ORDER BY total DESC
    `).all(req.user.store_id, monthStart, nextMonth);
    const productPerformance = db.prepare(`
        SELECT p.name, p.brand, p.category, SUM(si.quantity) as qty, SUM(si.subtotal) as revenue,
               SUM(COALESCE(i.price_cost, 0) * si.quantity) as estimated_cost,
               SUM(si.subtotal - COALESCE(i.price_cost, 0) * si.quantity) as estimated_profit
        FROM sale_items si JOIN sales s ON s.id = si.sale_id
        JOIN products p ON p.id = si.product_id LEFT JOIN inventory i ON i.product_id = p.id
        WHERE s.store_id = ? AND DATE(s.created_at) >= ? AND DATE(s.created_at) < ? AND s.status = 'active'
        GROUP BY p.id ORDER BY revenue DESC
    `).all(req.user.store_id, monthStart, nextMonth);
    const saleRegister = db.prepare(`
        SELECT s.order_number, DATE(s.created_at) as date, s.customer_name, u.name as seller_name,
               COALESCE(s.sale_type, 'varejo') as sale_type, s.payment_method, s.total, s.status
        FROM sales s JOIN users u ON u.id = s.seller_id
        WHERE s.store_id = ? AND DATE(s.created_at) >= ? AND DATE(s.created_at) < ?
        ORDER BY s.created_at DESC
    `).all(req.user.store_id, monthStart, nextMonth);
    const inventoryMovements = db.prepare(`
        SELECT m.type, COUNT(*) as operations, COALESCE(SUM(m.quantity), 0) as quantity
        FROM inventory_movements m JOIN products p ON p.id = m.product_id
        WHERE p.store_id = ? AND DATE(m.created_at) >= ? AND DATE(m.created_at) < ?
        GROUP BY m.type ORDER BY m.type
    `).all(req.user.store_id, monthStart, nextMonth);
    const openBoxMovements = db.prepare(`
        SELECT DATE(m.created_at) as date, p.name, p.brand, m.quantity, m.reason
        FROM inventory_movements m JOIN products p ON p.id = m.product_id
        WHERE p.store_id = ? AND m.type = 'open' AND DATE(m.created_at) >= ? AND DATE(m.created_at) < ?
        ORDER BY m.created_at DESC
    `).all(req.user.store_id, monthStart, nextMonth);
    const stockSnapshot = db.prepare(`
        SELECT p.name, p.brand, i.quantity_full, i.quantity_open, i.price_cost,
               (i.quantity_full + i.quantity_open) * i.price_cost as estimated_stock_cost
        FROM products p JOIN inventory i ON i.product_id = p.id
        WHERE p.store_id = ? AND p.active = 1 ORDER BY p.name
    `).all(req.user.store_id);
    const cashClosings = db.prepare(`
        SELECT closing_date, sales_count, cancelled_count, total_sales, total_cancelled,
               total_cash, total_card, total_pix, counted_cash, difference, notes
        FROM cash_closings WHERE store_id = ? AND closing_date >= ? AND closing_date < ? ORDER BY closing_date
    `).all(req.user.store_id, monthStart, nextMonth);
    
    res.json({ today: todaySales, week: weekSales, month: monthSales, monthKey: requestedMonth, dailySales,
        cancelledSales, salesByType, salesByPayment, salesBySeller, productPerformance, saleRegister,
        inventoryMovements, openBoxMovements, stockSnapshot, cashClosings, topProducts: productPerformance });
});

// جلب كل المبيعات
router.get('/all', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    const sales = db.prepare(`
        SELECT s.*, u.name as seller_name,
               COALESCE(SUM(si.quantity), 0) as total_items
        FROM sales s
        JOIN users u ON u.id = s.seller_id
        LEFT JOIN sale_items si ON si.sale_id = s.id
        WHERE s.store_id = ?
        GROUP BY s.id
        ORDER BY s.created_at DESC
        LIMIT 100
    `).all(req.user.store_id);
    
    res.json(sales);
});

// Owner view for sales where the customer requested a Nota Fiscal.
router.get('/nf-requests/count', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'forbidden' });
    const result = db.prepare(`SELECT COUNT(*) AS count FROM sales
        WHERE store_id = ? AND (nf_requested = 1 OR nf_status IN ('pending', 'processing'))
          AND COALESCE(nf_status, 'pending') IN ('pending', 'processing', 'none')`).get(req.user.store_id);
    res.json(result);
});

router.get('/nf-requests', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'forbidden' });
    const rows = db.prepare(`SELECT s.id, s.order_number, s.customer_name, s.customer_cpf, s.customer_phone,
        s.customer_cep, s.customer_address, s.frete, s.payment_method, s.sale_type,
        s.credit_installments, s.credit_fee_amount, s.discount_amount, s.total, s.created_at, s.nf_status, u.name AS seller_name,
        i.nf_number, i.xml_url, i.error_message, i.issued_at
        FROM sales s JOIN users u ON u.id = s.seller_id
        LEFT JOIN invoices i ON i.id = (SELECT id FROM invoices WHERE sale_id = s.id ORDER BY id DESC LIMIT 1)
        WHERE s.store_id = ? AND (s.nf_requested = 1 OR s.nf_status IN ('pending', 'processing', 'issued', 'rejected'))
        ORDER BY CASE s.nf_status WHEN 'pending' THEN 0 WHEN 'processing' THEN 1 ELSE 2 END, s.created_at DESC`).all(req.user.store_id);
    const getItems = db.prepare(`SELECT si.*, p.name AS product_name, p.brand AS product_brand,
        p.category AS product_category, p.barcode AS product_barcode
        FROM sale_items si JOIN products p ON p.id = si.product_id WHERE si.sale_id = ?`);
    res.json(rows.map((sale) => ({ ...sale, items: getItems.all(sale.id) })));
});

router.post('/:id/invoice', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'forbidden' });
    const sale = db.prepare(`SELECT id FROM sales WHERE id = ? AND store_id = ?
        AND (nf_requested = 1 OR nf_status IN ('pending', 'processing', 'issued', 'rejected'))`)
        .get(req.params.id, req.user.store_id);
    if (!sale) return res.status(404).json({ error: 'invoice_request_not_found' });
    const allowed = new Set(['pending', 'processing', 'issued', 'rejected']);
    const status = String(req.body.status || 'pending');
    const nfNumber = String(req.body.nf_number || '').trim() || null;
    const xmlUrl = String(req.body.xml_url || '').trim() || null;
    const errorMessage = String(req.body.error_message || '').trim() || null;
    if (!allowed.has(status)) return res.status(400).json({ error: 'invalid_invoice_status' });
    if (status === 'issued' && !nfNumber) return res.status(400).json({ error: 'invoice_number_required' });
    const save = db.transaction(() => {
        const existing = db.prepare('SELECT id FROM invoices WHERE sale_id = ? ORDER BY id DESC LIMIT 1').get(sale.id);
        if (existing) {
            db.prepare(`UPDATE invoices SET status = ?, nf_number = ?, xml_url = ?, error_message = ?,
                issued_at = CASE WHEN ? = 'issued' THEN COALESCE(issued_at, CURRENT_TIMESTAMP) ELSE NULL END WHERE id = ?`)
                .run(status, nfNumber, xmlUrl, errorMessage, status, existing.id);
        } else {
            db.prepare(`INSERT INTO invoices (sale_id, status, nf_number, xml_url, error_message, issued_at)
                VALUES (?, ?, ?, ?, ?, CASE WHEN ? = 'issued' THEN CURRENT_TIMESTAMP ELSE NULL END)`)
                .run(sale.id, status, nfNumber, xmlUrl, errorMessage, status);
        }
        db.prepare('UPDATE sales SET nf_requested = 1, nf_status = ? WHERE id = ?').run(status, sale.id);
    });
    try {
        save();
        req.app.get('io').emit('invoice_status_updated', { sale_id: sale.id, status });
        res.json({ success: true, status });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'invoice_update_failed' });
    }
});

// إلغاء بيع
router.post('/:id/cancel', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    const saleId = req.params.id;
    const sale = db.prepare('SELECT * FROM sales WHERE id = ? AND store_id = ?')
        .get(saleId, req.user.store_id);
    
    if (!sale) return res.status(404).json({ error: 'البيع غير موجود' });
    if (sale.status === 'cancelled') return res.status(400).json({ error: 'البيع ملغى بالفعل' });
    
    const cancelSale = db.transaction(() => {
        const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(saleId);
        for (const item of items) {
            db.prepare(`
                UPDATE inventory SET quantity_full = quantity_full + ?, updated_at = CURRENT_TIMESTAMP
                WHERE product_id = ?
            `).run(item.quantity, item.product_id);
            
            db.prepare(`
                INSERT INTO inventory_movements (product_id, type, quantity, reason)
                VALUES (?, 'in', ?, ?)
            `).run(item.product_id, item.quantity, `إلغاء بيع #${saleId}`);
        }
        
        db.prepare(`
            UPDATE sales SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(saleId);
    });
    
    try {
        cancelSale();
        req.app.get('io').emit('sale_cancelled', { sale_id: saleId });
        res.json({ success: true });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'فشل الإلغاء' });
    }
});

// تفاصيل بيع
router.get('/:id', authMiddleware, (req, res) => {
    const sale = db.prepare('SELECT * FROM sales WHERE id = ? AND store_id = ?')
        .get(req.params.id, req.user.store_id);
    if (!sale) return res.status(404).json({ error: 'sale_not_found' });
    if (req.user.role === 'seller' && sale.seller_id !== req.user.id) {
        return res.status(403).json({ error: 'غير مصرح' });
    }
    
    const items = db.prepare(`
        SELECT si.*, p.name as product_name, p.brand as product_brand,
               p.category as product_category, p.barcode as product_barcode
        FROM sale_items si
        JOIN products p ON p.id = si.product_id
        WHERE si.sale_id = ?
    `).all(req.params.id);
    const invoice = db.prepare('SELECT * FROM invoices WHERE sale_id = ? ORDER BY id DESC LIMIT 1').get(req.params.id) || null;
    res.json({ ...sale, items, invoice });
});

module.exports = router;
