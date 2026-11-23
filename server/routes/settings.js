const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { authMiddleware } = require('./auth');

// جلب إعدادات المتجر
router.get('/store', authMiddleware, (req, res) => {
    const store = db.prepare('SELECT * FROM stores WHERE id = ?').get(req.user.store_id);
    if (!store) return res.status(404).json({ error: 'المتجر غير موجود' });
    res.json(store);
});

// تحديث إعدادات المتجر
router.put('/store', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    const { name, language, nf_enabled } = req.body;
    db.prepare('UPDATE stores SET name = ?, language = ?, nf_enabled = ? WHERE id = ?')
      .run(name, language, nf_enabled ? 1 : 0, req.user.store_id);
    res.json({ success: true });
});

// نسخ احتياطي لقاعدة البيانات
router.post('/backup', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    try {
        const dbPath = path.join(__dirname, '..', 'data', 'lelsam.db');
        const backupDir = path.join(__dirname, '..', 'data', 'backups');
        if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
        
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const backupPath = path.join(backupDir, `lelsam-${timestamp}.db`);
        
        fs.copyFileSync(dbPath, backupPath);
        
        res.json({ success: true, backup: backupPath });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'فشل النسخ الاحتياطي' });
    }
});

// استعادة نسخة احتياطية
router.post('/restore', authMiddleware, express.raw({ type: 'application/octet-stream', limit: '50mb' }), (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'غير مصرح' });
    
    try {
        if (!req.body || req.body.length === 0) {
            return res.status(400).json({ error: 'لم يتم إرسال ملف' });
        }
        
        const dbPath = path.join(__dirname, '..', 'data', 'lelsam.db');
        const backupDir = path.join(__dirname, '..', 'data', 'backups');
        if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
        
        // احتفظ بنسخة من قاعدة البيانات الحالية قبل الاستبدال
        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const safetyBackup = path.join(backupDir, `pre-restore-${timestamp}.db`);
        if (fs.existsSync(dbPath)) {
            fs.copyFileSync(dbPath, safetyBackup);
        }
        
        // اكتب الملف الجديد
        fs.writeFileSync(dbPath, req.body);
        
        res.json({ success: true, message: 'تمت الاستعادة. يرجى إعادة تشغيل البرنامج.' });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: 'فشل الاستعادة: ' + e.message });
    }
});

module.exports = router;