"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SecretKeyMissingError = void 0;
exports.secretStorageMode = secretStorageMode;
exports.secretKeySource = secretKeySource;
exports.secretKeyMissingHint = secretKeyMissingHint;
exports.encryptSecret = encryptSecret;
exports.decryptSecret = decryptSecret;
exports.isEncryptedSecret = isEncryptedSecret;
exports.describeSecret = describeSecret;
const crypto_1 = require("crypto");
const PREFIX_ENC = 'enc:v1:';
const PREFIX_PLAIN = 'plain:';
class SecretKeyMissingError extends Error {
    constructor(message) {
        super(message);
        this.name = 'SecretKeyMissingError';
    }
}
exports.SecretKeyMissingError = SecretKeyMissingError;
const KEY_VARS = ['SECRET_KEY', 'CMS_SECRET_KEY'];
function keyVarName() {
    for (const name of KEY_VARS) {
        const raw = process.env[name];
        if (raw && raw.trim())
            return name;
    }
    return null;
}
function key() {
    const name = keyVarName();
    if (!name)
        return null;
    return (0, crypto_1.createHash)('sha256').update(process.env[name].trim(), 'utf8').digest();
}
function secretStorageMode() {
    return key() ? 'encrypted' : 'plaintext';
}
function secretKeySource() {
    return keyVarName();
}
function secretKeyMissingHint() {
    return `未配置 ${KEY_VARS[0]}(或历史别名 ${KEY_VARS[1]}):出于安全考虑,系统拒绝以明文保存密钥。请在环境变量中设置一个足够长的随机串后重试。`;
}
function encryptSecret(plain) {
    if (plain == null || plain === '')
        return null;
    const k = key();
    if (!k)
        throw new SecretKeyMissingError(secretKeyMissingHint());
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
        throw new SecretKeyMissingError(`已存在加密凭证,但 ${secretKeyMissingHint()}`);
    const [ivB64, tagB64, dataB64] = stored.slice(PREFIX_ENC.length).split(':');
    if (!ivB64 || !tagB64 || !dataB64)
        throw new Error('凭证密文格式非法');
    const decipher = (0, crypto_1.createDecipheriv)('aes-256-gcm', k, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}
function isEncryptedSecret(stored) {
    return !!stored && stored.startsWith(PREFIX_ENC);
}
function describeSecret(stored) {
    if (!stored)
        return 'empty';
    return isEncryptedSecret(stored) ? 'encrypted' : 'legacy-plaintext';
}
//# sourceMappingURL=secret-box.js.map