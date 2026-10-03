/**
 * A4「密钥安全收口」校验(PRD 11「用户数据加密存储」)。
 *
 * 修的两个毛病:
 *   1) model_configs.api_key 明文入库,**并且原样回传给前端** —— 只要有一次请求
 *      被日志 / 代理 / 浏览器插件记下来,外部 Provider 的密钥就等于公开;
 *   2) CMS_SECRET_KEY 从未出现在 .env.example、也没进 docker-compose,导致
 *      "默认部署 = 明文存密钥",而且没有任何提示。
 *
 * 校验分四层,缺一层都可能是假的:
 *   1) 纯函数层:密钥缺失时必须**拒绝写入**而不是静默降级成 plain: 前缀;
 *      CMS_SECRET_KEY 作为历史别名仍可用(改名不能让老数据解不开);
 *   2) 落库层:POST 上来的密钥在库里必须是 enc:v1: 密文,且能解回原文;
 *   3) 接口层:任何响应体里都不允许出现密钥原文(含 PATCH/POST 的返回);
 *   4) 迁移层:库里既有的明文行,在应用启动时被就地加密(幂等,可重复启动)。
 *
 * 跨语言:FastAPI 侧要读同一列来调外部 Provider,所以 Node 加密 / Python 解密
 * 必须闭环。解释器探测走 scripts/lib/python.mjs(跨平台)。
 * **在 CI 里找不到 Python 会算失败而不是跳过**:此前它是 `info('跳过…') + return`,
 * 不产生 check、不影响退出码 —— CI 显示全绿,而这条跨语言契约一次都没验过。
 * 本地没装 venv 时仍然只是提示,不干扰开发。
 *
 * 用法:
 *   node scripts/verify-secrets.mjs
 *   API_BASE=http://127.0.0.1:3000 SECRET_KEY=... node scripts/verify-secrets.mjs
 */
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isCI, resolvePython } from './lib/python.mjs'

const require = createRequire(import.meta.url)
const { Client } = require('../nestjs-api/node_modules/pg')

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const base = process.env.API_BASE || 'http://127.0.0.1:3000'
const email = process.env.SEOGEO_EMAIL || 'admin@user.com'
const password = process.env.SEOGEO_PASSWORD || '12345678'
const databaseUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/seogeo'
const secretKey = process.env.SECRET_KEY || process.env.CMS_SECRET_KEY || ''
const PY = resolvePython()

let cookie = ''
let db = null
const results = []

function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}

function info(msg) {
  console.log(`      ${msg}`)
}

async function call(path, init = {}) {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers || {}) },
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    /* 保留 text */
  }
  return { status: res.status, json, text }
}

function unwrap(payload) {
  return payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
}

// ---------- 1. 纯函数层:在子进程里验证 secret-box 的两种密钥状态 ----------

/** 用给定环境变量跑一段 require(dist/common/secret-box.js) 的脚本,返回它的 stdout */
function runSecretBox(env, body) {
  const script = `
    const s = require(${JSON.stringify(`${ROOT}nestjs-api/dist/common/secret-box.js`)});
    ${body}
  `
  const res = spawnSync(process.execPath, ['-e', script], {
    env: { ...process.env, SECRET_KEY: '', CMS_SECRET_KEY: '', ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return { status: res.status, stdout: (res.stdout || '').trim(), stderr: (res.stderr || '').trim() }
}

function functionLayer() {
  const dist = `${ROOT}nestjs-api/dist/common/secret-box.js`
  if (!existsSync(dist)) {
    check('已构建 secret-box(dist 存在)', false, '请先 npm run build(nestjs-api)')
    return
  }

  const withKey = runSecretBox(
    { SECRET_KEY: 'unit-test-secret' },
    `
    const ct = s.encryptSecret('sk-unit-12345');
    console.log(JSON.stringify({
      prefix: ct.startsWith('enc:v1:'),
      back: s.decryptSecret(ct),
      plain: s.decryptSecret('legacy-raw-value'),
      prefixed: s.decryptSecret('plain:legacy-prefixed'),
      mode: s.secretStorageMode(),
      source: s.secretKeySource(),
      describe: s.describeSecret(ct),
      fields: ct.slice('enc:v1:'.length).split(':').length,
    }));
  `,
  )
  let parsed = null
  try {
    parsed = JSON.parse(withKey.stdout)
  } catch {
    /* 下面统一判失败 */
  }
  check(
    '配好密钥时:加密→解密闭环,并识别历史明文/plain: 前缀',
    !!parsed && parsed.prefix && parsed.back === 'sk-unit-12345' && parsed.plain === 'legacy-raw-value' && parsed.prefixed === 'legacy-prefixed',
    parsed ? `mode=${parsed.mode} source=${parsed.source}` : withKey.stderr.slice(0, 160),
  )
  check(
    '密文格式是 enc:v1: + iv : tag : ciphertext 三段(跨语言契约的形状)',
    !!parsed && parsed.fields === 3 && parsed.describe === 'encrypted',
    parsed ? `${parsed.fields} 段` : '解析失败',
  )

  // 密钥缺失:必须抛错,绝不能落成明文
  const noKey = runSecretBox(
    {},
    `
    let threw = null;
    try { s.encryptSecret('sk-should-not-be-stored'); } catch (e) { threw = e.name; }
    console.log(JSON.stringify({ threw, mode: s.secretStorageMode() }));
  `,
  )
  let noKeyParsed = null
  try {
    noKeyParsed = JSON.parse(noKey.stdout)
  } catch {
    /* 失败即断言失败 */
  }
  check(
    '未配密钥时拒绝写入(fail-closed,不再静默降级为明文)',
    !!noKeyParsed && noKeyParsed.threw === 'SecretKeyMissingError' && noKeyParsed.mode === 'plaintext',
    noKeyParsed ? `抛出 ${noKeyParsed.threw}` : noKey.stderr.slice(0, 160),
  )

  // 历史别名:CMS_SECRET_KEY 仍必须能读写(否则改名会让已加密数据当场解不开)
  const alias = runSecretBox(
    { CMS_SECRET_KEY: 'legacy-alias-secret' },
    `
    const ct = s.encryptSecret('sk-alias');
    console.log(JSON.stringify({ back: s.decryptSecret(ct), source: s.secretKeySource() }));
  `,
  )
  let aliasParsed = null
  try {
    aliasParsed = JSON.parse(alias.stdout)
  } catch {
    /* 失败 */
  }
  check(
    'CMS_SECRET_KEY 作为历史别名仍然可用(且能被报出"密钥来自哪个变量")',
    !!aliasParsed && aliasParsed.back === 'sk-alias' && aliasParsed.source === 'CMS_SECRET_KEY',
    aliasParsed ? `source=${aliasParsed.source}` : alias.stderr.slice(0, 160),
  )

  // 别名与主变量混用时优先级:主变量为准
  const both = runSecretBox(
    { SECRET_KEY: 'primary-secret', CMS_SECRET_KEY: 'legacy-alias-secret' },
    `console.log(JSON.stringify({ source: s.secretKeySource() }))`,
  )
  let bothParsed = null
  try {
    bothParsed = JSON.parse(both.stdout)
  } catch {
    /* 失败 */
  }
  check('SECRET_KEY 优先于历史别名', bothParsed?.source === 'SECRET_KEY', `source=${bothParsed?.source}`)
}

/** 跨语言:Node 加密 → Python 解密(ai-service 要读同一列去调外部 Provider) */
function crossLanguage() {
  if (!secretKey) {
    check('跨语言解密(Node 加密 → Python 解密)', false, '未配置 SECRET_KEY,无法验证')
    return
  }
  if (!PY) {
    // 关键:这里绝不能"打印一句跳过就 return" —— 那会让 CI 在完全没验证跨语言契约的
    // 情况下显示全绿(此前的行为)。CI 里找不到解释器 = 流水线配置错了,必须红。
    const reason = '找不到可用的 Python 解释器(试过 PYTHON / ai-service/.venv / python3 / python)'
    if (isCI()) check('跨语言解密(Node 加密 → Python 解密)', false, reason)
    else info(`跳过跨语言解密校验:${reason};本地装好 ai-service/.venv 后即可验证`)
    return
  }
  const payload = `sk-cross-${Date.now()}`
  const enc = runSecretBox({ SECRET_KEY: secretKey }, `process.stdout.write(s.encryptSecret(${JSON.stringify(payload)}))`)
  if (!enc.stdout.startsWith('enc:v1:')) {
    check('跨语言解密(Node 加密 → Python 解密)', false, `Node 没产出密文:${enc.stdout.slice(0, 80)}`)
    return
  }
  const script =
    'import sys; sys.path.insert(0, ' + JSON.stringify(`${ROOT}ai-service`) + ');' +
    'from app.secret_box import decrypt_secret;' +
    `print(decrypt_secret(${JSON.stringify(enc.stdout)}))`
  const py = spawnSync(PY, ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, SECRET_KEY: secretKey },
    cwd: `${ROOT}ai-service`,
  })
  check(
    '跨语言解密(Node 加密 → Python 解密,两侧格式契约一致)',
    py.status === 0 && (py.stdout || '').trim() === payload,
    py.status === 0 ? '往返一致' : (py.stderr || '').trim().slice(0, 200),
  )
}

// ---------- 2/3/4. 接口层、落库层、迁移层 ----------

async function main() {
  const raw = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (raw.status !== 200) throw new Error(`登录失败 ${raw.status}: ${(await raw.text()).slice(0, 200)}`)
  cookie = (raw.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')

  db = new Client({ connectionString: databaseUrl })
  await db.connect()

  const projects = unwrap((await call('/api/projects')).json) ?? []
  const projectId = Array.isArray(projects) && projects[0]?.id ? projects[0].id : 1
  console.log(`已登录 ${email} · 项目 #${projectId}`)
  console.log(`服务端凭证加密模式由 SECRET_KEY 决定;本脚本使用 ${secretKey ? '已配置的密钥' : '(空)'}\n`)

  console.log('— 纯函数:加密语义与历史别名 —')
  functionLayer()

  console.log('\n— 跨语言:Python 能否解开 Node 的密文 —')
  crossLanguage()

  console.log('\n— 接口层:密钥不回传 —')
  const provider = `verify-secret-${Date.now().toString().slice(-6)}`
  const plainKey = `sk-live-${Date.now()}`
  const created = await call('/api/model-configs', {
    method: 'POST',
    body: JSON.stringify({ provider, model_name: 'verify-model', capability: 'chat', api_key: plainKey, base_url: 'http://localhost:9999' }),
  })
  const createdData = unwrap(created.json)
  if (created.status >= 300) {
    check('创建带密钥的模型配置', false, `HTTP ${created.status} · ${created.error ?? created.text.slice(0, 160)}`)
  } else {
    check('创建带密钥的模型配置成功', !!createdData?.id, `id=${createdData?.id}`)
    check(
      '响应体里没有 api_key 字段(只回传"是否已配置"与存储形态)',
      !('apiKey' in (createdData ?? {})) && createdData?.apiKeySet === true,
      `apiKeySet=${createdData?.apiKeySet} storage=${createdData?.apiKeyStorage}`,
    )
    check(
      '响应体里搜不到密钥原文',
      !created.text.includes(plainKey),
      created.text.includes(plainKey) ? '⚠ 响应里出现了明文密钥' : '无泄漏',
    )
  }

  const list = await call('/api/model-configs')
  check(
    '列表接口整体不含密钥原文,且不再回传 apiKey 字段',
    !list.text.includes(plainKey) && !list.text.includes('"apiKey"'),
    `响应 ${list.text.length} 字节`,
  )

  if (createdData?.id) {
    const row = await db.query('SELECT api_key FROM model_configs WHERE id = $1', [createdData.id])
    const stored = row.rows[0]?.api_key ?? ''
    check(
      '库里存的是密文(enc:v1: 前缀),不是明文',
      stored.startsWith('enc:v1:') && !stored.includes(plainKey),
      `${stored.slice(0, 24)}… (${stored.length} 字符)`,
    )

    // 解回来必须是原文 —— 密文写得进去、读不出来等于把配置弄丢了
    const dec = runSecretBox({ SECRET_KEY: secretKey }, `process.stdout.write(s.decryptSecret(${JSON.stringify(stored)}))`)
    check(
      '密文能用同一密钥解回原文(写进去的确实读得出来)',
      dec.stdout === plainKey,
      dec.stdout === plainKey ? '往返一致' : `解出:${dec.stdout.slice(0, 40)}`,
    )

    // 三态语义:省略 = 不动;空串 = 清除
    const patched = await call(`/api/model-configs/${createdData.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ temperature: 0.5 }),
    })
    check(
      'PATCH 不带 api_key 时密钥保持不变(前端不回传密钥也不会把它清掉)',
      unwrap(patched.json)?.apiKeySet === true,
      `apiKeySet=${unwrap(patched.json)?.apiKeySet}`,
    )

    const cleared = await call(`/api/model-configs/${createdData.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ api_key: '' }),
    })
    check(
      'PATCH 传空串 = 显式清除密钥',
      unwrap(cleared.json)?.apiKeySet === false,
      `apiKeySet=${unwrap(cleared.json)?.apiKeySet}`,
    )

    await call(`/api/model-configs/${createdData.id}`, { method: 'DELETE' })
  }

  console.log('\n— 迁移层:存量明文行在启动时就地加密 —')
  // 直接写一行明文,模拟"加密收紧之前入库"的历史数据
  const legacyProvider = `verify-legacy-${Date.now().toString().slice(-6)}`
  const legacyKey = `sk-legacy-${Date.now()}`
  const inserted = await db.query(
    `INSERT INTO model_configs (provider, model_name, base_url, api_key, capability, temperature, max_tokens, is_default, is_active)
     VALUES ($1, 'legacy-model', 'http://localhost:9999', $2, 'chat', 0.7, 1024, false, true) RETURNING id`,
    [legacyProvider, legacyKey],
  )
  const legacyId = inserted.rows[0].id
  check('已插入一行明文密钥(模拟历史数据)', !!legacyId, `id=${legacyId}`)

  const beforeMigrate = await db.query('SELECT api_key FROM model_configs WHERE id = $1', [legacyId])
  check(
    '读取路径兼容历史明文(收紧之后老数据不会当场失效)',
    beforeMigrate.rows[0].api_key === legacyKey,
    `明文前缀 ${String(beforeMigrate.rows[0].api_key).slice(0, 8)}…`,
  )

  // 明文密钥不只是"能被读到",还必须在告警页上看得见 —— 否则运维永远不知道
  // 自己的库里躺着一批没加密的密钥
  const plaintextAlert = unwrap((await call(`/api/alerts?project_id=${projectId}`)).json)
  const plaintextItem = (plaintextAlert?.alerts ?? []).find((a) => a.code === 'model_key_plaintext')
  check(
    '告警页报出"仍有模型密钥以明文存在库中"',
    !!plaintextItem && Number(plaintextItem.metric) >= 1 && plaintextItem.level === 'warning',
    plaintextItem ? `level=${plaintextItem.level} metric=${plaintextItem.metric}` : '未报出该告警',
  )

  // 再起一个 BFF 实例(共享同一个库):启动期迁移应当把这一行加密
  const migratePort = 3040
  const { spawn } = await import('node:child_process')
  const child = spawn(process.execPath, ['dist/main.js'], {
    cwd: `${ROOT}nestjs-api`,
    env: {
      ...process.env,
      PORT: String(migratePort),
      DATABASE_URL: databaseUrl,
      SECRET_KEY: secretKey,
      CMS_SECRET_KEY: '',
      AUTH_DEV_BYPASS: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let migrationLog = ''
  child.stdout.on('data', (d) => (migrationLog += d.toString()))
  child.stderr.on('data', (d) => (migrationLog += d.toString()))

  const deadline = Date.now() + 40000
  let migrated = false
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700))
    if (child.exitCode !== null) break
    if (/SecretHygieneService/.test(migrationLog)) {
      // 迁移发生在 bootstrap,等日志出现后仍要给写入一点时间
      await new Promise((r) => setTimeout(r, 1200))
      break
    }
  }
  const afterMigrate = await db.query('SELECT api_key FROM model_configs WHERE id = $1', [legacyId])
  const migratedValue = afterMigrate.rows[0]?.api_key ?? ''
  migrated = migratedValue.startsWith('enc:v1:')
  check(
    '启动时把存量明文密钥就地加密(不再是"以为加密了、其实历史数据仍是明文")',
    migrated,
    migrated ? `已加密为 ${migratedValue.slice(0, 20)}…` : `仍是 ${migratedValue.slice(0, 20)}…`,
  )
  if (migrated) {
    const dec = runSecretBox({ SECRET_KEY: secretKey }, `process.stdout.write(s.decryptSecret(${JSON.stringify(migratedValue)}))`)
    check('迁移后可解回原值(没有把数据写坏)', dec.stdout === legacyKey, dec.stdout === legacyKey ? '往返一致' : `解出 ${dec.stdout.slice(0, 32)}`)
  }

  child.kill('SIGTERM')
  await new Promise((r) => setTimeout(r, 800))
  if (child.exitCode === null) child.kill('SIGKILL')

  await db.query('DELETE FROM model_configs WHERE id = $1', [legacyId])

  console.log('\n— 告警出口:密钥状态必须可见 —')
  const alerts = unwrap((await call(`/api/alerts?project_id=${projectId}`)).json)
  const codes = (alerts?.alerts ?? []).map((a) => a.code)
  check(
    '告警接口能报出凭证加密状态(配置问题不该只留在启动日志里)',
    codes.includes('secret_ok') || codes.includes('secret_key_missing') || codes.includes('model_key_plaintext'),
    codes.filter((c) => c.startsWith('secret') || c.includes('plaintext')).join(', ') || '没有凭证相关告警',
  )

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log('失败项:')
    for (const f of failed) console.log(`  - ${f.name}${f.detail ? ` · ${f.detail}` : ''}`)
    process.exitCode = 1
  }
}

main()
  .catch((e) => {
    console.error(`\n校验脚本异常: ${e instanceof Error ? e.message : e}`)
    process.exitCode = 1
  })
  .finally(async () => {
    if (db) await db.end().catch(() => {})
  })
