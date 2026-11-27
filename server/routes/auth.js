const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('../db');

// Resolve a persistent, random JWT secret. A per-installation secret is stored
// in the data directory so tokens survive restarts, while never being hardcoded.
function resolveJwtSecret() {
    if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
    const dataDir = process.env.SAMTECH_DATA_DIR || path.join(__dirname, '..', 'data');
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    const secretFile = path.join(dataDir, '.jwt-secret');
    try {
        const saved = fs.readFileSync(secretFile, 'utf8').trim();
        if (saved) return saved;
    } catch (_) {}
    const generated = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
}

const JWT_SECRET = resolveJwtSecret();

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

router.get('/account', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });

    const user = db.prepare('SELECT id, name, email, language FROM users WHERE id = ? AND role = ?')
        .get(req.user.id, 'owner');
    if (!user) return res.status(404).json({ error: 'حساب المالك غير موجود' });
    res.json(user);
});

router.put('/account', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });

    const { currentPassword, email, newPassword } = req.body;
    if (!currentPassword) {
        return res.status(400).json({ error: 'كلمة المرور الحالية مطلوبة' });
    }

    const user = db.prepare('SELECT * FROM users WHERE id = ? AND role = ?').get(req.user.id, 'owner');
    if (!user) return res.status(404).json({ error: 'حساب المالك غير موجود' });
    if (!bcrypt.compareSync(currentPassword, user.password_hash || '')) {
        return res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة' });
    }

    const nextEmail = typeof email === 'string' ? email.trim().toLowerCase() : user.email;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
        return res.status(400).json({ error: 'البريد الإلكتروني غير صالح' });
    }

    const duplicate = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(nextEmail, user.id);
    if (duplicate) {
        return res.status(409).json({ error: 'البريد الإلكتروني مستخدم بالفعل' });
    }

    let passwordHash = user.password_hash;
    if (newPassword) {
        if (newPassword.length < 6) {
            return res.status(400).json({ error: 'كلمة المرور يجب أن تتكون من 6 أحرف على الأقل' });
        }
        passwordHash = bcrypt.hashSync(newPassword, 10);
    }

    db.prepare('UPDATE users SET email = ?, password_hash = ? WHERE id = ?')
        .run(nextEmail, passwordHash, user.id);

    res.json({ success: true, email: nextEmail });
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