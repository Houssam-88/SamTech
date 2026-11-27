const path = require('path');
const fs = require('fs');
const net = require('net');
const { app, BrowserWindow, dialog } = require('electron');

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    let mainWindow;
    let serverModule;
    let db;

    app.on('second-instance', () => {
        if (!mainWindow) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
    });

    async function waitForServer(server) {
        if (!server.listening) {
            await new Promise((resolve, reject) => {
                const onListening = () => { server.off('error', onError); resolve(); };
                const onError = (error) => { server.off('listening', onListening); reject(error); };
                server.once('listening', onListening);
                server.once('error', onError);
            });
        }
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('SamTech server did not report its network port.');
        const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
        if (!response.ok) throw new Error(`SamTech server health check failed (${response.status}).`);
        return address.port;
    }

    async function findAvailablePort(start = 3000, attempts = 20) {
        for (let port = start; port < start + attempts; port += 1) {
            const available = await new Promise((resolve) => {
                const probe = net.createServer();
                probe.once('error', () => resolve(false));
                probe.listen(port, '0.0.0.0', () => probe.close(() => resolve(true)));
            });
            if (available) return port;
        }
        throw new Error(`No available SamTech server port found between ${start} and ${start + attempts - 1}.`);
    }

    async function chooseServerPort(appData) {
        const portFile = path.join(appData, 'server-port.json');
        let preferredPort = 3000;
        try {
            const saved = JSON.parse(fs.readFileSync(portFile, 'utf8')).port;
            if (Number.isInteger(saved) && saved >= 3000 && saved <= 3019) preferredPort = saved;
        } catch (_) {}
        const port = await findAvailablePort(preferredPort);
        fs.writeFileSync(portFile, JSON.stringify({ port }), 'utf8');
        return port;
    }

    app.whenReady().then(async () => {
        const appData = app.getPath('userData');
        fs.mkdirSync(appData, { recursive: true });
        process.env.SAMTECH_DATA_DIR = path.join(appData, 'data');
        process.env.SAMTECH_UPLOADS_DIR = path.join(appData, 'uploads');
        process.env.SAMTECH_LICENSE_FILE = path.join(appData, 'license.lic');
        process.env.SAMTECH_LICENSE_PUBLIC_KEY = path.join(app.getAppPath(), 'server', 'license-public.pem');
        try {
            // Keep one stable port per installation so saved language and mobile
            // addresses persist, while avoiding any old server occupying that port.
            process.env.PORT = String(await chooseServerPort(appData));
            serverModule = require('./server/server.js');
            db = require('./server/db.js');
            const serverPort = await waitForServer(serverModule.server);

            mainWindow = new BrowserWindow({
                width: 1440,
                height: 900,
                minWidth: 1050,
                minHeight: 700,
                show: false,
                autoHideMenuBar: true,
                webPreferences: {
                    contextIsolation: true,
                    nodeIntegration: false,
                    sandbox: true
                }
            });

            mainWindow.once('ready-to-show', () => mainWindow.show());
            await mainWindow.loadURL(`http://127.0.0.1:${serverPort}`);
            mainWindow.on('closed', () => { mainWindow = null; });
        } catch (error) {
            dialog.showErrorBox('SamTech', `تعذر تشغيل البرنامج.\n\n${error.message}`);
            app.quit();
        }
    });

    app.on('before-quit', () => {
        if (serverModule && serverModule.server.listening) {
            serverModule.server.close();
        }
        if (db && db.open) db.close();
    });

    app.on('window-all-closed', () => app.quit());
}
