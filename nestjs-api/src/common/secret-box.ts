import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'

/**
 * CMS 凭证的静态加密(PRD 11「用户数据加密存储」)。
 *
 * 站点配置里存的是 WordPress 应用密码 / webhook 令牌 —— 这类密钥一旦随数据库一起泄露,
 * 攻击者可以直接往用户的站点发内容。用 AES-256-GCM 加密,密钥来自环境变量 CMS_SECRET_KEY。
 *
 * 未配置密钥时降级为明文存储,但会打上 `plain:` 前缀并在启动时告警 —— 明确标记比
 * 假装加密更诚实:至少运维能一眼看出当前处于哪种模式。
 */
const PREFIX_ENC = 'enc:v1:'
const PREFIX_PLAIN = 'plain:'

function key(): Buffer | null {
  const raw = process.env.CMS_SECRET_KEY
  if (!raw || !raw.trim()) return null
  // 任意长度的口令收敛成 32 字节密钥
  return createHash('sha256').update(raw.trim(), 'utf8').digest()
}

export function secretStorageMode(): 'encrypted' | 'plaintext' {
  return key() ? 'encrypted' : 'plaintext'
}

export function encryptSecret(plain: string | null | undefined): string | null {
  if (plain == null || plain === '') return null
  const k = key()
  if (!k) return PREFIX_PLAIN + plain
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', k, iv)
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `${PREFIX_ENC}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`
}

export function decryptSecret(stored: string | null | undefined): string | null {
  if (!stored) return null
  if (stored.startsWith(PREFIX_PLAIN)) return stored.slice(PREFIX_PLAIN.length)
  if (!stored.startsWith(PREFIX_ENC)) return stored
  const k = key()
  if (!k) throw new Error('CMS_SECRET_KEY 缺失,无法解密已保存的 CMS 凭证')
  const [ivB64, tagB64, dataB64] = stored.slice(PREFIX_ENC.length).split(':')
  if (!ivB64 || !tagB64 || !dataB64) throw new Error('CMS 凭证密文格式非法')
  const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8')
}
