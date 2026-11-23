const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');

const JWT_SECRET = process.env.JWT_SECRET || 'samtech-secret-key-change-me';

router.post('/setup-owner', (req, res) => {
    const { name, email, password, storeName, language } = req.body;
    
    const ownerCount = db.prepare('SELECT COUNT(*) as count FROM users WHERE role = ?').get('owner');
    if (ownerCount.count > 0) {
        return res.status(400).json({ error: 'المالك موجود بالفعل' });
    }
    
    const hash = bcrypt.hashSync(password, 10);
    const store = db.prepare('SELECT id FROM stores LIMIT 1').get();
    
    const result = db.prepare(`
        INSERT INTO users (store_id, name, email, role, password_hash, language)
        VALUES (?, ?, ?, 'owner', ?, ?)
    `).run(store.id, name, email, hash, language || 'pt');
    
    if (storeName) {
        db.prepare('UPDATE stores SET name = ?, language = ? WHERE id = ?')
          .run(storeName, language || 'pt', store.id);
    }
    
    res.json({ success: true, userId: result.lastInsertRowid });
});

router.post('/owner-login', (req, res) => {
    const { email, password } = req.body;
    const user = db.prepare('SELECT * FROM users WHERE email = ? AND role = ?').get(email, 'owner');
    if (!user) return res.status(401).json({ error: 'بيانات غير صحيحة' });
    
    const valid = bcrypt.compareSync(password, user.password_hash);
    if (!valid) return res.status(401).json({ error: 'بيانات غير صحيحة' });
    
    const token = jwt.sign(
        { id: user.id, role: 'owner', store_id: user.store_id, language: user.language }, 
        JWT_SECRET, 
        { expiresIn: '12h' }
    );
    res.json({ token, user: { id: user.id, name: user.name, language: user.language } });
});

router.post('/seller-login', (req, res) => {
    const { pin } = req.body;
    const user = db.prepare('SELECT * FROM users WHERE pin = ? AND role = ? AND active = 1').get(pin, 'seller');
    if (!user) return res.status(401).json({ error: 'PIN غير صحيح' });
    
    const token = jwt.sign(
        { id: user.id, role: 'seller', store_id: user.store_id, language: user.language }, 
        JWT_SECRET, 
        { expiresIn: '12h' }
    );
    res.json({ token, user: { id: user.id, name: user.name, language: user.language } });
});

function authMiddleware(req, res, next) {
    const token = req.headers.authorization?.replace('Bearer ', '');
    if (!token) return res.status(401).json({ error: 'غير مصرح' });
    
    try {
        req.user = jwt.verify(token, JWT_SECRET);
        next();
    } catch (e) {
        res.status(401).json({ error: 'توكن غير صالح' });
    }
}

module.exports = router;
module.exports.authMiddleware = authMiddleware;
module.exports.JWT_SECRET = JWT_SECRET;