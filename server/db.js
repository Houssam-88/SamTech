const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const dataDir = process.env.SAMTECH_DATA_DIR || path.join(__dirname, 'data');
const DB_PATH = path.join(dataDir, 'lelsam.db');
if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
db.exec(schema);

db.exec(`
CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    store_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    cpf TEXT,
    phone TEXT,
    cep TEXT,
    address TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (store_id) REFERENCES stores(id)
);
CREATE INDEX IF NOT EXISTS idx_customers_store ON customers(store_id);
`);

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

// ترقيات آمنة — كل مجموعة معزولة بأخطائها كي لا يوقف فشل جزءٍ بقيّة الترقيات
function migrate(label, fn) {
    try { fn(); } catch (e) { console.error(`Migration error (${label}):`, e.message); }
}

migrate('sales', () => {
    const salesCols = db.prepare("PRAGMA table_info(sales)").all();
    if (!salesCols.some(c => c.name === 'status')) db.exec("ALTER TABLE sales ADD COLUMN status TEXT DEFAULT 'active'");
    if (!salesCols.some(c => c.name === 'cancelled_at')) db.exec("ALTER TABLE sales ADD COLUMN cancelled_at DATETIME");
    if (!salesCols.some(c => c.name === 'customer_phone')) db.exec("ALTER TABLE sales ADD COLUMN customer_phone TEXT");
    if (!salesCols.some(c => c.name === 'sale_type')) db.exec("ALTER TABLE sales ADD COLUMN sale_type TEXT DEFAULT 'varejo'");
    if (!salesCols.some(c => c.name === 'order_number')) db.exec("ALTER TABLE sales ADD COLUMN order_number TEXT");
    if (!salesCols.some(c => c.name === 'credit_installments')) db.exec("ALTER TABLE sales ADD COLUMN credit_installments INTEGER DEFAULT 1");
    if (!salesCols.some(c => c.name === 'credit_fee_notice')) db.exec("ALTER TABLE sales ADD COLUMN credit_fee_notice INTEGER DEFAULT 0");
    if (!salesCols.some(c => c.name === 'credit_final_total')) db.exec("ALTER TABLE sales ADD COLUMN credit_final_total REAL");
    if (!salesCols.some(c => c.name === 'credit_fee_amount')) db.exec("ALTER TABLE sales ADD COLUMN credit_fee_amount REAL DEFAULT 0");
    if (!salesCols.some(c => c.name === 'customer_id')) db.exec("ALTER TABLE sales ADD COLUMN customer_id INTEGER");
    if (!salesCols.some(c => c.name === 'discount_percent')) db.exec("ALTER TABLE sales ADD COLUMN discount_percent REAL DEFAULT 0");
    if (!salesCols.some(c => c.name === 'discount_amount')) db.exec("ALTER TABLE sales ADD COLUMN discount_amount REAL DEFAULT 0");
    if (!salesCols.some(c => c.name === 'client_sale_id')) db.exec("ALTER TABLE sales ADD COLUMN client_sale_id TEXT");
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_client_sale_id ON sales(client_sale_id) WHERE client_sale_id IS NOT NULL");
});

migrate('products-barcode', () => {
    const productCols = db.prepare("PRAGMA table_info(products)").all();
    if (!productCols.some(c => c.name === 'barcode')) db.exec("ALTER TABLE products ADD COLUMN barcode TEXT");
    db.exec("CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(store_id, barcode)");
});

migrate('sales-order-number', () => {
    const salesWithoutNumber = db.prepare("SELECT id FROM sales WHERE order_number IS NULL OR order_number = ''").all();
    const updateOrderNumber = db.prepare("UPDATE sales SET order_number = ? WHERE id = ?");
    for (const sale of salesWithoutNumber) {
        updateOrderNumber.run(`ST-${String(sale.id).padStart(6, '0')}`, sale.id);
    }
});

migrate('inventory', () => {
    const invCols = db.prepare("PRAGMA table_info(inventory)").all();
    if (!invCols.some(c => c.name === 'min_stock')) {
        db.exec("ALTER TABLE inventory ADD COLUMN min_stock INTEGER DEFAULT 5");
        console.log('✅ تم إضافة عمود min_stock');
    }
    if (!invCols.some(c => c.name === 'price_wholesale')) {
        db.exec("ALTER TABLE inventory ADD COLUMN price_wholesale REAL DEFAULT 0");
        db.exec("UPDATE inventory SET price_wholesale = price_sell WHERE price_wholesale IS NULL OR price_wholesale = 0");
        console.log('✅ تم إضافة عمود price_wholesale');
    }
});

migrate('sale_items', () => {
    const saleItemCols = db.prepare("PRAGMA table_info(sale_items)").all();
    if (!saleItemCols.some(c => c.name === 'reference_price')) {
        db.exec("ALTER TABLE sale_items ADD COLUMN reference_price REAL DEFAULT 0");
    }
    if (!saleItemCols.some(c => c.name === 'discount_percent')) {
        db.exec("ALTER TABLE sale_items ADD COLUMN discount_percent REAL DEFAULT 0");
    }
});

const storeCount = db.prepare('SELECT COUNT(*) as count FROM stores').get();
if (storeCount.count === 0) {
    db.prepare(`INSERT INTO stores (name, tax_regime, nf_enabled, language) VALUES (?, ?, ?, ?)`)
        .run('Loja do Perfume', 'MEI', 0, 'pt');
    console.log('✅ تم إنشاء المتجر الافتراضي');
}

module.exports = db;
