const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('./auth');

// ملخص اليوم
router.get('/summary', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const date = req.query.date || new Date().toISOString().slice(0, 10);
    
    const summary = db.prepare(`
        SELECT COUNT(*) as sales_count, COALESCE(SUM(total), 0) as total_sales
        FROM sales WHERE store_id = ? AND DATE(created_at) = ? AND status = 'active'
    `).get(req.user.store_id, date);
    
    const cancelled = db.prepare(`
        SELECT COUNT(*) as cancelled_count, COALESCE(SUM(total), 0) as total_cancelled
        FROM sales WHERE store_id = ? AND DATE(created_at) = ? AND status = 'cancelled'
    `).get(req.user.store_id, date);
    
    const byPayment = db.prepare(`
        SELECT payment_method, COUNT(*) as count, COALESCE(SUM(total), 0) as total
        FROM sales WHERE store_id = ? AND DATE(created_at) = ? AND status = 'active'
        GROUP BY payment_method
    `).all(req.user.store_id, date);
    
    const bySeller = db.prepare(`
        SELECT u.name, COUNT(*) as count, COALESCE(SUM(s.total), 0) as total
        FROM sales s JOIN users u ON u.id = s.seller_id
        WHERE s.store_id = ? AND DATE(s.created_at) = ? AND s.status = 'active'
        GROUP BY u.id ORDER BY total DESC
    `).all(req.user.store_id, date);
    
    const existingClosing = db.prepare(`
        SELECT * FROM cash_closings WHERE store_id = ? AND closing_date = ?
    `).get(req.user.store_id, date);
    
    const cashSale = byPayment.find(p => p.payment_method === 'dinheiro');
    
    res.json({
        date,
        sales_count: summary.sales_count,
        total_sales: summary.total_sales,
        cancelled_count: cancelled.cancelled_count,
        total_cancelled: cancelled.total_cancelled,
        by_payment: byPayment,
        by_seller: bySeller,
        expected_cash: cashSale ? cashSale.total : 0,
        existing_closing: existingClosing || null
    });
});

// إغلاق الصندوق
router.post('/close', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const { closing_date, counted_cash, notes } = req.body;
    if (!closing_date) return res.status(400).json({ error: 'Date required' });
    
    const existing = db.prepare(`SELECT id FROM cash_closings WHERE store_id = ? AND closing_date = ?`)
        .get(req.user.store_id, closing_date);
    if (existing) return res.status(400).json({ error: 'already_closed' });
    
    const summary = db.prepare(`
        SELECT COUNT(*) as sales_count, COALESCE(SUM(total), 0) as total_sales
        FROM sales WHERE store_id = ? AND DATE(created_at) = ? AND status = 'active'
    `).get(req.user.store_id, closing_date);
    
    const cancelled = db.prepare(`
        SELECT COUNT(*) as cancelled_count, COALESCE(SUM(total), 0) as total_cancelled
        FROM sales WHERE store_id = ? AND DATE(created_at) = ? AND status = 'cancelled'
    `).get(req.user.store_id, closing_date);
    
    const byPayment = db.prepare(`
        SELECT payment_method, COALESCE(SUM(total), 0) as total
        FROM sales WHERE store_id = ? AND DATE(created_at) = ? AND status = 'active'
        GROUP BY payment_method
    `).all(req.user.store_id, closing_date);
    
    const cashTotal = byPayment.find(p => p.payment_method === 'dinheiro')?.total || 0;
    const cardTotal = byPayment.find(p => p.payment_method === 'cartao')?.total || 0;
    const pixTotal = byPayment.find(p => p.payment_method === 'pix')?.total || 0;
    const counted = parseFloat(counted_cash) || 0;
    const difference = counted - cashTotal;
    
    const result = db.prepare(`
        INSERT INTO cash_closings 
        (store_id, closing_date, sales_count, cancelled_count, total_sales, total_cancelled, total_cash, total_card, total_pix, counted_cash, difference, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
        req.user.store_id, closing_date, summary.sales_count, cancelled.cancelled_count,
        summary.total_sales, cancelled.total_cancelled, cashTotal, cardTotal, pixTotal,
        counted, difference, notes || null, req.user.id
    );
    
    res.json({ success: true, id: result.lastInsertRowid });
});

// سجل الإغلاقات
router.get('/history', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const closings = db.prepare(`
        SELECT c.*, u.name as closed_by_name
        FROM cash_closings c
        LEFT JOIN users u ON u.id = c.created_by
        WHERE c.store_id = ?
        ORDER BY c.closing_date DESC LIMIT 50
    `).all(req.user.store_id);
    res.json(closings);
});

module.exports = router;