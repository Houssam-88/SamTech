const express = require('express');
const router = express.Router();
const path = require('path');
const multer = require('multer');
const db = require('../db');
const { authMiddleware } = require('./auth');

const uploadsDir = process.env.SAMTECH_UPLOADS_DIR || path.join(__dirname, '..', 'uploads');
if (!require('fs').existsSync(uploadsDir)) require('fs').mkdirSync(uploadsDir, { recursive: true });
const storage = multer.diskStorage({
    destination: (req, file, cb) => cb(null, uploadsDir),
    filename: (req, file, cb) => cb(null, Date.now() + path.extname(file.originalname))
});
const upload = multer({ storage });

router.get('/', authMiddleware, (req, res) => {
    const products = db.prepare(`
        SELECT p.*, i.quantity_full, i.quantity_open, i.price_sell, i.price_wholesale, i.price_cost, COALESCE(i.min_stock, 5) as min_stock
        FROM products p
        LEFT JOIN inventory i ON i.product_id = p.id
        WHERE p.store_id = ? AND p.active = 1
        ORDER BY p.name
    `).all(req.user.store_id);
    res.json(products);
});

router.get('/:id', authMiddleware, (req, res) => {
    const product = db.prepare(`
        SELECT p.*, i.quantity_full, i.quantity_open, i.price_sell, i.price_wholesale, i.price_cost, COALESCE(i.min_stock, 5) as min_stock
        FROM products p
        LEFT JOIN inventory i ON i.product_id = p.id
        WHERE p.id = ? AND p.store_id = ?
    `).get(req.params.id, req.user.store_id);
    if (!product) return res.status(404).json({ error: 'Not found' });
    
    const children = db.prepare(`
        SELECT p.*, i.quantity_full, i.quantity_open, i.price_sell, i.price_wholesale, COALESCE(i.min_stock, 5) as min_stock
        FROM products p
        LEFT JOIN inventory i ON i.product_id = p.id
        WHERE p.parent_id = ? AND p.active = 1
    `).all(req.params.id);
    res.json({ ...product, children });
});

router.post('/upload-image', authMiddleware, upload.single('image'), (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'No file' });
    res.json({ url: '/uploads/' + req.file.filename });
});

router.post('/', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const { name, brand, category, parent_id, image_url, barcode, is_sample, price_cost, price_sell, price_wholesale, quantity_full, min_stock } = req.body;
    const result = db.prepare(`
        INSERT INTO products (store_id, parent_id, name, brand, category, image_url, barcode, is_sample)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(req.user.store_id, parent_id || null, name, brand || null, category || null, image_url || null, barcode || null, is_sample ? 1 : 0);
    const productId = result.lastInsertRowid;
    db.prepare(`
        INSERT INTO inventory (product_id, quantity_full, quantity_open, price_cost, price_sell, price_wholesale, min_stock)
        VALUES (?, ?, 0, ?, ?, ?, ?)
    `).run(productId, quantity_full || 0, price_cost || 0, price_sell || 0, price_wholesale || price_sell || 0, min_stock || 5);
    res.json({ success: true, id: productId });
});

router.put('/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const { name, brand, category, image_url, barcode, is_sample, parent_id, price_cost, price_sell, price_wholesale, quantity_full, min_stock } = req.body;
    db.prepare(`
        UPDATE products SET name = ?, brand = ?, category = ?, image_url = ?, barcode = ?, is_sample = ?, parent_id = ?
        WHERE id = ? AND store_id = ?
    `).run(name, brand || null, category || null, image_url || null, barcode || null, is_sample ? 1 : 0, parent_id || null, req.params.id, req.user.store_id);
    db.prepare(`
        UPDATE inventory SET quantity_full = ?, price_cost = ?, price_sell = ?, price_wholesale = ?, min_stock = ?, updated_at = CURRENT_TIMESTAMP
        WHERE product_id = ?
    `).run(quantity_full || 0, price_cost || 0, price_sell || 0, price_wholesale || price_sell || 0, min_stock || 5, req.params.id);
    res.json({ success: true });
});

router.delete('/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    db.prepare('UPDATE products SET active = 0 WHERE id = ? AND store_id = ?').run(req.params.id, req.user.store_id);
    res.json({ success: true });
});

module.exports = router;
