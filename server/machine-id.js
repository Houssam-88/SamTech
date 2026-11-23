const os = require('os');
const crypto = require('crypto');

function getMachineId() {
    const parts = [
        os.hostname(),
        os.platform(),
        os.arch(),
        os.cpus()[0]?.model || '',
    ];
    const raw = parts.join('|');
    return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
}

module.exports = getMachineId;

if (require.main === module) {
    console.log(getMachineId());
}