const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('./auth');

// جلب كل البائعين
router.get('/', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    const sellers = db.prepare(`
        SELECT id, name, pin, active, language, created_at
        FROM users WHERE store_id = ? AND role = 'seller' AND active = 1
        ORDER BY name
    `).all(req.user.store_id);
    res.json(sellers);
});

// إضافة بائع
router.post('/', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    const { name, pin, language } = req.body;
    
    if (typeof pin !== 'string' || !/^\d{4,}$/.test(pin)) {
        return res.status(400).json({ error: 'pin_min_length' });
    }
    
    // التأكد أن PIN غير مستخدم
    const existing = db.prepare("SELECT id FROM users WHERE pin = ? AND role = 'seller' AND active = 1").get(pin);
    if (existing) return res.status(400).json({ error: 'pin_already_used' });
    
    const result = db.prepare(`
        INSERT INTO users (store_id, name, role, pin, language)
        VALUES (?, ?, 'seller', ?, ?)
    `).run(req.user.store_id, name, pin, language || 'pt');
    
    res.json({ success: true, id: result.lastInsertRowid });
});

// تعديل بائع
router.put('/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    const { name, pin, language, active } = req.body;
    db.prepare(`
        UPDATE users SET name = ?, pin = ?, language = ?, active = ?
        WHERE id = ? AND store_id = ? AND role = 'seller'
    `).run(name, pin, language || 'pt', active ? 1 : 0, req.params.id, req.user.store_id);
    
    res.json({ success: true });
});

// حذف بائع (تعطيل)
router.delete('/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    db.prepare('UPDATE users SET active = 0 WHERE id = ? AND store_id = ? AND role = ?')
      .run(req.params.id, req.user.store_id, 'seller');
    res.json({ success: true });
});

module.exports = router;
