const express = require('express');
const router = express.Router();
const db = require('../db');
const { authMiddleware } = require('./auth');

router.get('/', authMiddleware, (req, res) => {
    const query = String(req.query.q || '').trim();
    const customers = db.prepare(`
        SELECT id, name, cpf, phone, cep, address, created_at, updated_at
        FROM customers
        WHERE store_id = ? AND (? = '' OR name LIKE ? OR cpf LIKE ? OR phone LIKE ?)
        ORDER BY name COLLATE NOCASE LIMIT 500
    `).all(req.user.store_id, query, `%${query}%`, `%${query}%`, `%${query}%`);
    res.json(customers);
});

router.post('/', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const { name, cpf, phone, cep, address } = req.body;
    if (!String(name || '').trim()) return res.status(400).json({ error: 'customer_name_required' });
    const result = db.prepare(`
        INSERT INTO customers (store_id, name, cpf, phone, cep, address)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(req.user.store_id, String(name).trim(), cpf || null, phone || null, cep || null, address || null);
    res.json({ success: true, id: result.lastInsertRowid });
});

router.put('/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const { name, cpf, phone, cep, address } = req.body;
    if (!String(name || '').trim()) return res.status(400).json({ error: 'customer_name_required' });
    const result = db.prepare(`
        UPDATE customers SET name = ?, cpf = ?, phone = ?, cep = ?, address = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND store_id = ?
    `).run(String(name).trim(), cpf || null, phone || null, cep || null, address || null, req.params.id, req.user.store_id);
    if (!result.changes) return res.status(404).json({ error: 'customer_not_found' });
    res.json({ success: true });
});

router.delete('/:id', authMiddleware, (req, res) => {
    if (req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
    const result = db.prepare('DELETE FROM customers WHERE id = ? AND store_id = ?').run(req.params.id, req.user.store_id);
    if (!result.changes) return res.status(404).json({ error: 'customer_not_found' });
    res.json({ success: true });
});

module.exports = router;
