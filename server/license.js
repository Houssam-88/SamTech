{"data":"{\"client\":\"Loja do Perfume\",\"expires\":\"2027-12-31\"}","signature":"EnOKFlK2kEdxaDwDV6qLmeCyU1YTVChWraMrKsllkZ0d78e2nk4WAtyehnE/j1gkNKNvh7uZ2MtwrlHfGElIoOCOk31x4a4jGLJ1yd6tu9NLD6HRyuHQBrFgHfmdn07hAZn9u1xpOk/rW3jtREv0q6dmuV7JZy+3MS0sRyZHPYBpgGKRgIAaGkLB1NnBQyAvAX7IpRCvcwks2/gc2WzsDJvG5s2+5zkNK2Ron/P9Mrqpbzm6An9RN6nTBTeLsa8P1248woLqmU/GOju5Ynfh8VLmOz0D8kcp6TkFU0cNon0WxcOd/dr3rhQ6+0Lt8etFX5HfPqxcGwmjhVBms3SLPQ=="}const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const getMachineId = require('../machine-id');

const PUBLIC_KEY = fs.readFileSync(path.join(__dirname, '..', 'license-public.pem'), 'utf8');
const LICENSE_FILE = path.join(__dirname, '..', 'license.lic');

// التحقق من حالة التفعيل
router.get('/status', (req, res) => {
    if (!fs.existsSync(LICENSE_FILE)) {
        return res.json({ activated: false });
    }
    try {
        const license = JSON.parse(fs.readFileSync(LICENSE_FILE, 'utf8'));
        const data = JSON.parse(license.data);
        
        // 1. التحقق من التوقيع
        const isValid = crypto.verify('sha256', Buffer.from(license.data), {
            key: PUBLIC_KEY,
            padding: crypto.constants.RSA_PKCS1_PSS_PADDING
        }, Buffer.from(license.signature, 'base64'));
        
        if (!isValid) return res.json({ activated: false });
        
        // 2. التحقق من تاريخ الانتهاء
        if (new Date() > new Date(data.expires)) {
            return res.json({ activated: false, expired: true });
        }
        
        // 3. التحقق من بصمة الجهاز
        const currentMachineId = getMachineId();
        if (license.machine_id !== currentMachineId) {
            return res.json({ 
                activated: false, 
                error: 'machine_mismatch',
                message: 'هذا الترخيص مخصص لجهاز آخر. يرجى التواصل مع المطور.'
            });
        }
        
        res.json({ activated: true, client: data.client, expires: data.expires });
    } catch (e) {
        res.json({ activated: false });
    }
});

// تفعيل البرنامج
router.post('/activate', (req, res) => {
    const { key } = req.body;
    if (!key) return res.status(400).json({ error: 'مفتاح فارغ' });
    
    try {
        const parts = key.trim().split('.');
        if (parts.length !== 2) throw new Error('صيغة المفتاح غير صحيحة');
        
        const [dataB64, sigB64] = parts;
        const dataStr = Buffer.from(dataB64, 'base64').toString('utf8');
        const signature = Buffer.from(sigB64, 'base64');
        
        // التحقق من التوقيع
        const isValid = crypto.verify('sha256', Buffer.from(dataStr), {
            key: PUBLIC_KEY,
            padding: crypto.constants.RSA_PKCS1_PSS_PADDING
        }, signature);
        
        if (!isValid) throw new Error('مفتاح غير صالح');
        
        const data = JSON.parse(dataStr);
        if (new Date() > new Date(data.expires)) throw new Error('انتهت صلاحية المفتاح');
        
        // حفظ الترخيص مع بصمة الجهاز
        const machineId = getMachineId();
        const licenseFile = JSON.stringify({
            data: dataStr,
            signature: sigB64,
            machine_id: machineId
        });
        fs.writeFileSync(LICENSE_FILE, licenseFile);
        
        res.json({ success: true, client: data.client, expires: data.expires });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

module.exports = router;