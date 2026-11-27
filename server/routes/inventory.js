const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('./auth');

// قائمة المنتجات المنخفضة المخزون
router.get('/low-stock', authMiddleware, (req, res) => {
    const items = db.prepare(`
        SELECT p.id, p.name, p.brand, p.image_url, i.quantity_full, COALESCE(i.min_stock, 5) as min_stock
        FROM products p
        JOIN inventory i ON i.product_id = p.id
        WHERE p.store_id = ? AND p.active = 1 AND i.quantity_full <= COALESCE(i.min_stock, 5)
        ORDER BY i.quantity_full ASC
    `).all(req.user.store_id);
    res.json(items);
});

// تعديل الحد الأدنى
router.put('/:productId/min-stock', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const { min_stock } = req.body;
    db.prepare("UPDATE inventory SET min_stock = ? WHERE product_id = ?")
        .run(parseInt(min_stock) || 0, req.params.productId);
    res.json({ success: true });
});

// جلب مخزون منتج
router.get('/:productId', authMiddleware, (req, res) => {
    const inv = db.prepare('SELECT * FROM inventory WHERE product_id = ?').get(req.params.productId);
    res.json(inv || {});
});

// إضافة مخزون
router.post('/:productId/add', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const { quantity, reason } = req.body;
    const productId = req.params.productId;
    db.prepare(`UPDATE inventory SET quantity_full = quantity_full + ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ?`).run(quantity, productId);
    db.prepare(`INSERT INTO inventory_movements (product_id, type, quantity, reason) VALUES (?, 'in', ?, ?)`).run(productId, quantity, reason || 'Stock add');
    res.json({ success: true });
});

// فتح عبوة للعرض
router.post('/:productId/open', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const { quantity } = req.body;
    const productId = req.params.productId;
    const inv = db.prepare('SELECT * FROM inventory WHERE product_id = ?').get(productId);
    if (!inv || inv.quantity_full < quantity) return res.status(400).json({ error: 'insufficient_stock' });
    db.prepare(`UPDATE inventory SET quantity_full = quantity_full - ?, quantity_open = quantity_open + ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ?`).run(quantity, quantity, productId);
    db.prepare(`INSERT INTO inventory_movements (product_id, type, quantity, reason) VALUES (?, 'open', ?, 'Open box')`).run(productId, quantity);
    res.json({ success: true });
});

// تعديل الأسعار
router.put('/:productId/price', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const { price_cost, price_sell, price_wholesale } = req.body;
    db.prepare(`UPDATE inventory SET price_cost = ?, price_sell = ?, price_wholesale = ?, updated_at = CURRENT_TIMESTAMP WHERE product_id = ?`)
        .run(price_cost, price_sell, price_wholesale || price_sell, req.params.productId);
    res.json({ success: true });
});

module.exports = router;