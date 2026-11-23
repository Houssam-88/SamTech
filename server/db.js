const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const DB_PATH = path.join(__dirname, 'data', 'lelsam.db');
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

// جدول إغلاق الصندوق
db.exec(`
CREATE TABLE IF NOT EXISTS cash_closings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    store_id INTEGER NOT NULL,
    closing_date DATE NOT NULL,
    sales_count INTEGER DEFAULT 0,
    cancelled_count INTEGER DEFAULT 0,
    total_sales REAL DEFAULT 0,
    total_cancelled REAL DEFAULT 0,
    total_cash REAL DEFAULT 0,
    total_card REAL DEFAULT 0,
    total_pix REAL DEFAULT 0,
    counted_cash REAL DEFAULT 0,
    difference REAL DEFAULT 0,
    notes TEXT,
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (store_id) REFERENCES stores(id),
    FOREIGN KEY (created_by) REFERENCES users(id)
);
`);

// ترقيات آمنة
try {
    const salesCols = db.prepare("PRAGMA table_info(sales)").all();
    if (!salesCols.some(c => c.name === 'status')) db.exec("ALTER TABLE sales ADD COLUMN status TEXT DEFAULT 'active'");
    if (!salesCols.some(c => c.name === 'cancelled_at')) db.exec("ALTER TABLE sales ADD COLUMN cancelled_at DATETIME");
    if (!salesCols.some(c => c.name === 'customer_phone')) db.exec("ALTER TABLE sales ADD COLUMN customer_phone TEXT");
    
    const invCols = db.prepare("PRAGMA table_info(inventory)").all();
    if (!invCols.some(c => c.name === 'min_stock')) {
        db.exec("ALTER TABLE inventory ADD COLUMN min_stock INTEGER DEFAULT 5");
        console.log('✅ تم إضافة عمود min_stock');
    }
} catch (e) { console.error('Migration error:', e.message); }

const storeCount = db.prepare('SELECT COUNT(*) as count FROM stores').get();
if (storeCount.count === 0) {
    db.prepare(`INSERT INTO stores (name, tax_regime, nf_enabled, language) VALUES (?, ?, ?, ?)`)
        .run('Loja do Perfume', 'MEI', 0, 'pt');
    console.log('✅ تم إنشاء المتجر الافتراضي');
}

module.exports = db;