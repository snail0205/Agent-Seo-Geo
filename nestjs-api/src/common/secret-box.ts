import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto'

/**
 * 静态密钥加密(PRD 11「用户数据加密存储」)。
 *
 * 存进来的是两类凭据:站点配置里的 WordPress 应用密码 / webhook 令牌,以及
 * 模型配置里外部 Provider 的 api_key。这类密钥一旦随数据库一起泄露,攻击者可以
 * 直接往用户的站点发内容、或者拿用户的额度烧模型。统一用 AES-256-GCM 加密。
 *
 * 密钥来源:SECRET_KEY(推荐),CMS_SECRET_KEY 作为历史别名继续被接受 —— 这个变量
 * 早已存在于部署环境里,直接改名会让所有已加密的数据当场解不开。
 *
 * 未配置密钥时**拒绝写入**(抛 SecretKeyMissingError),而不是像早先那样静默降级成
 * `plain:` 明文。理由:把密钥明文写进数据库是"看起来存了、其实等于没加密",
 * 而调用方(模型配置中心 / 站点配置)完全可以把错误如实回报给管理员。
 * 读取路径保留 `plain:` 兼容分支,老数据不会因为这次收紧而丢。
 *
 * 跨服务:Python 侧(ai-service/app/secret_box.py)必须能解开这里的密文 ——
 * ai-service 直接读 model_configs 拿外部 Provider 的 key。两边的格式(前缀 / 字段顺序 /
 * base64 / 密钥派生)因此是**契约**,改动必须同步。
 */
const PREFIX_ENC = 'enc:v1:'
const PREFIX_PLAIN = 'plain:'

/** 密钥缺失时抛出:调用方应把它转成"服务未正确配置"的响应,而不是回落明文。 */
export class SecretKeyMissingError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SecretKeyMissingError'
  }
}

/** 主变量优先,历史别名兜底 —— 顺序即优先级,不要随意调换。 */
const KEY_VARS = ['SECRET_KEY', 'CMS_SECRET_KEY'] as const

function keyVarName(): string | null {
  for (const name of KEY_VARS) {
    const raw = process.env[name]
    if (raw && raw.trim()) return name
  }
  return null
}

function key(): Buffer | null {
  const name = keyVarName()
  if (!name) return null
  // 任意长度的口令收敛成 32 字节密钥(与 Python 侧 hashlib.sha256 一致)
  return createHash('sha256').update(process.env[name]!.trim(), 'utf8').digest()
}

export function secretStorageMode(): 'encrypted' | 'plaintext' {
  return key() ? 'encrypted' : 'plaintext'
}

/** 当前密钥来自哪个环境变量(没配置则为 null)。用于启动日志与告警页。 */
export function secretKeySource(): string | null {
  return keyVarName()
}

/** 密钥缺失时的可读原因,给响应与告警复用。 */
export function secretKeyMissingHint(): string {
  return `未配置 ${KEY_VARS[0]}(或历史别名 ${KEY_VARS[1]}):出于安全考虑,系统拒绝以明文保存密钥。请在环境变量中设置一个足够长的随机串后重试。`
}

export function encryptSecret(plain: string | null | undefined): string | null {
  if (plain == null || plain === '') return null
  const k = key()
  if (!k) throw new SecretKeyMissingError(secretKeyMissingHint())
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
  if (!k) throw new SecretKeyMissingError(`已存在加密凭证,但 ${secretKeyMissingHint()}`)
  const [ivB64, tagB64, dataB64] = stored.slice(PREFIX_ENC.length).split(':')
  if (!ivB64 || !tagB64 || !dataB64) throw new Error('凭证密文格式非法')
  const decipher = createDecipheriv('aes-256-gcm', k, Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8')
}

export function isEncryptedSecret(stored: string | null | undefined): boolean {
  return !!stored && stored.startsWith(PREFIX_ENC)
}

/**
 * 库里/入参里这个字段当前是什么形态。三态而非布尔,是因为"没设"和"设成了明文"
 * 在告警与迁移里的处置完全不同。
 */
export function describeSecret(stored: string | null | undefined): 'encrypted' | 'legacy-plaintext' | 'empty' {
  if (!stored) return 'empty'
  return isEncryptedSecret(stored) ? 'encrypted' : 'legacy-plaintext'
}
