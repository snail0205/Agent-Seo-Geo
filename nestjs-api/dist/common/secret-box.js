"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.secretStorageMode = secretStorageMode;
exports.encryptSecret = encryptSecret;
exports.decryptSecret = decryptSecret;
const crypto_1 = require("crypto");
const PREFIX_ENC = 'enc:v1:';
const PREFIX_PLAIN = 'plain:';
function key() {
    const raw = process.env.CMS_SECRET_KEY;
    if (!raw || !raw.trim())
        return null;
    return (0, crypto_1.createHash)('sha256').update(raw.trim(), 'utf8').digest();
}
function secretStorageMode() {
    return key() ? 'encrypted' : 'plaintext';
}
function encryptSecret(plain) {
    if (plain == null || plain === '')
        return null;
    const k = key();
    if (!k)
        return PREFIX_PLAIN + plain;
    const iv = (0, crypto_1.randomBytes)(12);
    const cipher = (0, crypto_1.createCipheriv)('aes-256-gcm', k, iv);
    const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${PREFIX_ENC}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}
function decryptSecret(stored) {
    if (!stored)
        return null;
    if (stored.startsWith(PREFIX_PLAIN))
        return stored.slice(PREFIX_PLAIN.length);
    if (!stored.startsWith(PREFIX_ENC))
        return stored;
    const k = key();
    if (!k)
        throw new Error('CMS_SECRET_KEY 缺失,无法解密已保存的 CMS 凭证');
    const [ivB64, tagB64, dataB64] = stored.slice(PREFIX_ENC.length).split(':');
    if (!ivB64 || !tagB64 || !dataB64)
        throw new Error('CMS 凭证密文格式非法');
    const decipher = (0, crypto_1.createDecipheriv)('aes-256-gcm', k, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}
//# sourceMappingURL=secret-box.js.map