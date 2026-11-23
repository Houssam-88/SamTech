const crypto = require('crypto');
const fs = require('fs');

const privateKey = fs.readFileSync('license-private.pem', 'utf8');

// ← غيّر هذه المعلومات لكل عميل
const keyData = {
    client: "Loja do Perfume",
    expires: "2027-12-31",
    machine_id: process.argv[2] || "ضع-بصمة-جهاز-العميل-هنا"
};

if (keyData.machine_id === "ضع-بصمة-جهاز-العميل-هنا") {
    console.error('❌ خطأ: يجب تحديد بصمة جهاز العميل.');
    console.error('   الاستخدام: node generate-key.js <machine_id>');
    process.exit(1);
}

const dataStr = JSON.stringify(keyData);
const signature = crypto.sign('sha256', Buffer.from(dataStr), {
    key: privateKey,
    padding: crypto.constants.RSA_PKCS1_PSS_PADDING
});

const activationKey = Buffer.from(dataStr).toString('base64') + '.' + signature.toString('base64');

console.log('🔑 مفتاح التفعيل لعميلك:');
console.log('');
console.log(activationKey);
console.log('');
console.log('العميل:', keyData.client);
console.log('ينتهي في:', keyData.expires);
console.log('بصمة الجهاز:', keyData.machine_id);