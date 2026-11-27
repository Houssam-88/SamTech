const express = require('express');
const cors = require('cors');
const path = require('path');
const http = require('http');
const { Server } = require('socket.io');
const db = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// The desktop app loads the UI from the same local origin, and the mobile app
// connects over the LAN. Allow same-origin/localhost and private-network
// clients only; reject other origins.
function isAllowedOrigin(origin) {
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) return true;
    if (/^https?:\/\/(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(origin)) return true;
    return false;
}

const corsOptions = {
    origin: (origin, callback) => {
        if (!origin || isAllowedOrigin(origin)) return callback(null, true);
        callback(new Error('origin_not_allowed'));
    }
};

app.use(cors(corsOptions));
app.use(express.json());
app.use(express.static(path.join(__dirname, '..', 'admin-ui')));
app.use('/seller', express.static(path.join(__dirname, '..', 'seller-ui')));
const uploadsDir = process.env.SAMTECH_UPLOADS_DIR || path.join(__dirname, 'uploads');
app.use('/uploads', express.static(uploadsDir));

app.set('io', io);

app.use('/api/auth', require('./routes/auth'));
app.use('/api/products', require('./routes/products'));
app.use('/api/inventory', require('./routes/inventory'));
app.use('/api/sales', require('./routes/sales'));
app.use('/api/sellers', require('./routes/sellers'));
app.use('/api/customers', require('./routes/customers'));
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

app.use('/api', (req, res) => {
    res.status(404).json({ error: 'api_route_not_found', path: req.originalUrl });
});

app.use((err, req, res, next) => {
    if (req.originalUrl.startsWith('/api/')) {
        console.error('API request failed:', err);
        return res.status(err.status || 500).json({ error: 'api_request_failed' });
    }
    next(err);
});

const PORT = Number(process.env.PORT || 3000);
server.listen(PORT, '0.0.0.0', () => {
    const activePort = server.address().port;
    process.env.PORT = String(activePort);
    app.set('port', activePort);
    console.log(`🚀 SamTech يعمل على المنفذ ${PORT}`);
    console.log(`💻 واجهة المالك: http://localhost:${PORT}`);
    console.log(`📱 واجهة البائع: http://[IP-الكمبيوتر]:${PORT}/seller`);
});

process.on('SIGINT', () => {
    console.log('\n🛑 إغلاق آمن...');
    db.close();
    process.exit(0);
});

module.exports = { app, io, server };
