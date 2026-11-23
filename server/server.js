const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');
const db = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'admin-ui')));
app.use('/seller', express.static(path.join(__dirname, '..', 'seller-ui')));
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

app.set('io', io);

app.use('/api/auth', require('./routes/auth'));
app.use('/api/products', require('./routes/products'));
app.use('/api/inventory', require('./routes/inventory'));
app.use('/api/sales', require('./routes/sales'));
app.use('/api/sellers', require('./routes/sellers'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/license', require('./routes/license'));
app.use('/api/cash-closing', require('./routes/cash-closing'));

io.on('connection', (socket) => {
    console.log('📱 جهاز متصل:', socket.id);
    socket.on('disconnect', () => console.log('📴 جهاز断开:', socket.id));
});

app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

const PORT = 3000;
server.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 SamTech يعمل على المنفذ ${PORT}`);
    console.log(`💻 واجهة المالك: http://localhost:${PORT}`);
    console.log(`📱 واجهة البائع: http://[IP-الكمبيوتر]:${PORT}/seller`);
});

process.on('SIGINT', () => {
    console.log('\n🛑 إغلاق آمن...');
    db.close();
    process.exit(0);
});

module.exports = { app, io };