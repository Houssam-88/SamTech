const bcrypt = require('bcryptjs');
const db = require('./db');

const EMAIL = 'admin@samtech.com';
const PASSWORD = 'admin123';
const NAME = 'Owner';

const hash = bcrypt.hashSync(PASSWORD, 10);

// ابحث عن أي مالك موجود
const existingOwner = db.prepare("SELECT id, email FROM users WHERE role = 'owner' LIMIT 1").get();

if (existingOwner) {
    // تحديث البريد وكلمة المرور
    db.prepare('UPDATE users SET email = ?, password_hash = ?, name = ?, active = 1 WHERE id = ?')
        .run(EMAIL, hash, NAME, existingOwner.id);
    console.log('✅ تم تحديث حساب المالك');
    console.log('   البريد:', EMAIL);
    console.log('   كلمة المرور:', PASSWORD);
} else {
    // إنشاء مالك جديد
    const store = db.prepare('SELECT id FROM stores LIMIT 1').get();
    if (!store) {
        db.prepare("INSERT INTO stores (name, tax_regime, nf_enabled, language) VALUES ('SamTech', 'MEI', 0, 'ar')").run();
    }
    const storeId = db.prepare('SELECT id FROM stores LIMIT 1').get().id;
    db.prepare("INSERT INTO users (store_id, name, email, role, password_hash, language, active) VALUES (?, ?, ?, 'owner', ?, 'ar', 1)")
        .run(storeId, NAME, EMAIL, hash);
    console.log('✅ تم إنشاء حساب مالك جديد');
    console.log('   البريد:', EMAIL);
    console.log('   كلمة المرور:', PASSWORD);
}

db.close();