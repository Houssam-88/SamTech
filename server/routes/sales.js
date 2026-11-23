const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('./auth');

// إنشاء بيع جديد
router.post('/', authMiddleware, (req, res) => {
    const {
        customer_name, customer_cpf, customer_cep, customer_address, customer_phone,
        frete, payment_method, items, nf_requested
    } = req.body;
    
    if (!items || items.length === 0) return res.status(400).json({ error: 'السلة فارغة' });
    
    for (const item of items) {
        const inv = db.prepare('SELECT * FROM inventory WHERE product_id = ?').get(item.product_id);
        if (!inv || inv.quantity_full < item.quantity) {
            return res.status(400).json({ error: 'insufficient_stock', product_id: item.product_id });
        }
    }
    
    let total = 0;
    for (const item of items) total += item.unit_price * item.quantity;
    total += frete || 0;
    
    const createSale = db.transaction(() => {
        const saleResult = db.prepare(`
            INSERT INTO sales (store_id, seller_id, customer_name, customer_cpf, customer_cep, customer_address, customer_phone, frete, total, payment_method, nf_requested, nf_status, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
        `).run(
            req.user.store_id, req.user.id,
            customer_name || null, customer_cpf || null, customer_cep || null, customer_address || null,
            customer_phone || null,
            frete || 0, total, payment_method || null,
            nf_requested ? 1 : 0,
            nf_requested ? 'pending' : 'none'
        );
        
        const saleId = saleResult.lastInsertRowid;
        
        for (const item of items) {
            db.prepare(`
                INSERT INTO sale_items (sale_id, product_id, quantity, unit_price, subtotal)
                VALUES (?, ?, ?, ?, ?)
            `).run(saleId, item.product_id, item.quantity, item.unit_price, item.unit_price * item.quantity);
            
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
        req.app.get('io').emit('sale_created', { sale_id: saleId });
        res.json({ success: true, sale_id: saleId, total });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'فشل إنشاء البيع' });
    }
});

// جلب مبيعات البائع الحالي
router.get('/my-sales', authMiddleware, (req, res) => {
    const sales = db.prepare(`
        SELECT * FROM sales WHERE seller_id = ? AND status != 'cancelled' ORDER BY created_at DESC LIMIT 50
    `).all(req.user.id);
    res.json(sales);
});

// تقرير المبيعات
router.get('/report/summary', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    const today = new Date().toISOString().slice(0, 10);
    const weekAgo = new Date(Date.now() - 7*24*60*60*1000).toISOString().slice(0, 10);
    const monthAgo = new Date(Date.now() - 30*24*60*60*1000).toISOString().slice(0, 10);
    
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
        FROM sales WHERE store_id = ? AND DATE(created_at) >= ? AND status != 'cancelled'
    `).get(req.user.store_id, monthAgo);
    
    const topProducts = db.prepare(`
        SELECT p.name, SUM(si.quantity) as qty, SUM(si.subtotal) as total
        FROM sale_items si
        JOIN sales s ON s.id = si.sale_id
        JOIN products p ON p.id = si.product_id
        WHERE s.store_id = ? AND DATE(s.created_at) >= ? AND s.status != 'cancelled'
        GROUP BY p.id ORDER BY qty DESC LIMIT 10
    `).all(req.user.store_id, monthAgo);
    
    res.json({ today: todaySales, week: weekSales, month: monthSales, topProducts });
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
    if (!sale) return res.status(404).json({ error: 'البيع غير موجود' });
    
    const items = db.prepare(`
        SELECT si.*, p.name as product_name
        FROM sale_items si
        JOIN products p ON p.id = si.product_id
        WHERE si.sale_id = ?
    `).all(req.params.id);
    
    res.json({ ...sale, items });
});

module.exports = router;