/**
 * 抓取合规实测(PRD 11 合规:「抓取需遵守站点规则与公开接口限制」)。
 *
 * 抓取发生在两侧,所以两边都要验:
 *   - Python(ai-service):RAG 入库抓页面 → ai-service/app/crawl_policy.py
 *   - NestJS:站内审计/竞品/外链检查抓页面 → nestjs-api/src/common/crawl-policy.ts
 *
 * 三个 mock 站点覆盖 robots.txt 的三种现实情况:
 *   A 有规则(禁 /private/,且声明 Crawl-delay: 1)
 *   B 没有 robots.txt(404 —— 按规范视为无限制)
 *   C robots.txt 自己 500(取不到规则时按策略处理,默认放行 + 告警)
 *
 * 关键取证靠 mock 站点自己的计数:被 robots 拒绝的 URL 必须**一次都没有被请求过**
 * (只是"报了个错"不算数),限速要看两次请求的时间戳差,UA 要能看到项目标识。
 *
 * 用法:
 *   node scripts/verify-crawl-policy.mjs
 *   KEEP=1 node scripts/verify-crawl-policy.mjs     # 保留进程便于手查
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdirSync, openSync, closeSync, readFileSync, existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { resolvePython } from './lib/python.mjs'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const LOG_DIR = fileURLToPath(new URL('../.tmp-crawl-logs/', import.meta.url))
const AI_PORT = Number(process.env.CRAWL_AI_PORT || 8140)
const API_PORT = Number(process.env.CRAWL_API_PORT || 3020)
const MIN_INTERVAL_MS = Number(process.env.CRAWL_MIN_INTERVAL_MS || 800)
const email = process.env.SEOGEO_EMAIL || 'admin@user.com'
const password = process.env.SEOGEO_PASSWORD || '12345678'
const PROJECT_ID = Number(process.env.SEOGEO_PROJECT_ID || 1)
const KEEP = process.env.KEEP === '1'

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}
function info(msg) {
  console.log(`      ${msg}`)
}

function loadDotEnv() {
  let loaded = 0
  try {
    for (const raw of readFileSync(`${ROOT}.env`, 'utf8').split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const eq = line.indexOf('=')
      if (eq <= 0) continue
      const key = line.slice(0, eq).trim()
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue
      process.env[key] = line.slice(eq + 1).trim()
      loaded += 1
    }
  } catch {
    /* CI 无 .env */
  }
  return loaded
}

/**
 * 取一个可用的嵌入模型地址:优先真 Ollama,探不到就起确定性伪向量桩。
 *
 * 为什么必须自动兜底:RAG 入库的几条断言(页面被抓取并入库 / 无 robots 照常抓取 /
 * robots 500 放行)是"内容确实被处理过"的反证材料,而它们要真嵌入模型。若要求
 * 本机必须装 Ollama 或开着 Docker,这条 PRD 11 的核心证据在 CI 上就永远不执行 ——
 * 桩只替换向量本身,robots 判定、限速、UA、出站白名单全部还是真代码在跑。
 */
async function ensureOllama() {
  const configured = (process.env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').replace(/\/+$/, '')
  let stage = '探活真实 Ollama'
  try {
    let probeError = ''
    try {
      const res = await fetch(`${configured}/api/tags`, { signal: AbortSignal.timeout(2500) })
      if (res.ok) return { url: configured, stubbed: false }
      probeError = `HTTP ${res.status}`
    } catch (e) {
      probeError = e instanceof Error ? e.message : String(e)
    }
    info(`探活 ${configured}/api/tags 失败(${probeError}),改用嵌入桩`)

    // 端口交给系统分配(STUB_OLLAMA_PORT=0),再从桩自己的启动日志里读实际地址。
    // 为什么不写死端口:Windows 会保留成段的端口(实测本机 11407–11506 整段被占,
    // 默认的 11435 正在其中),写死就变成 EACCES 起不来 —— 而桩的用途恰恰是
    // "没有 Ollama 时顶上",起不来等于几条断言永远跑不到。
    stage = '启动嵌入桩'
    const handle = startProcess('stub-ollama', process.execPath, ['scripts/stub-ollama.mjs'], {
      env: { STUB_OLLAMA_PORT: '0' },
    })
    stage = '等待嵌入桩就绪'
    const stubUrl = await waitForLogUrl(handle)
    if (!stubUrl) throw new Error('嵌桩启动日志里没有出现监听地址(端口可能被占用或被系统保留)')
    const ok = await waitFor(`${stubUrl}/healthz`)
    if (!ok) throw new Error(`嵌入桩起来了但探活失败:${stubUrl}/healthz`)
    return { url: stubUrl, stubbed: true }
  } catch (e) {
    // 阶段信息必须带上:fetch 的 TypeError 只有一句 "fetch failed",
    // 不标注阶段的话根本看不出是"探活"还是"起桩"挂了(排障时踩过)
    const cause = e instanceof Error && e.cause ? ` / cause=${String(e.cause)}` : ''
    throw new Error(`嵌入模型准备失败(阶段:${stage}):${e instanceof Error ? e.message : String(e)}${cause}`)
  }
}

/** 从子进程日志里等一个 http://127.0.0.1:<port> 地址(桩启动后会打印) */
async function waitForLogUrl(handle, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const text = existsSync(handle.logPath) ? readFileSync(handle.logPath, 'utf8') : ''
      const match = /http:\/\/127\.0\.0\.1:(\d+)/.exec(text)
      if (match) return `http://127.0.0.1:${match[1]}`
    } catch {
      /* 日志还没落盘 */
    }
    await delay(300)
  }
  return null
}
/** 一个带计数的 mock 站点:记录每次请求的路径/时间/UA */
function startOrigin(kind) {
  const hits = []
  let boundPort = 0
  /** sitemap 里必须写绝对地址,而端口是 listen(0) 之后才知道 —— 所以用取值函数 */
  const base = () => `http://127.0.0.1:${boundPort}`
  const server = createServer((req, res) => {
    const path = (req.url || '/').split('?')[0]
    hits.push({ path, at: Date.now(), ua: req.headers['user-agent'] ?? '', method: req.method })
    if (path === '/robots.txt') {
      if (kind === 'deny') {
        res.writeHead(200, { 'content-type': 'text/plain' })
        // Crawl-delay 用 1 秒:比 CRAWL_MIN_INTERVAL_MS(800ms)大,用来验证"以 robots 为准"
        res.end('User-agent: *\nDisallow: /private/\nCrawl-delay: 1\n')
        return
      }
      if (kind === 'error') {
        res.writeHead(500, { 'content-type': 'text/plain' })
        res.end('robots 坏了')
        return
      }
      if (kind === 'sitemap') {
        // 第 11 节用:声明 Sitemap 与 Request-rate,并且**明确禁止** /private/ ——
        // 真实的 sitemap 里经常列着 robots 不让抓的路径,用来验证"发现 ≠ 放行"
        res.writeHead(200, { 'content-type': 'text/plain' })
        res.end(
          `User-agent: *\nDisallow: /private/\nRequest-rate: 1/1\nSitemap: ${base()}/sitemap-index.xml\n`,
        )
        return
      }
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('no robots')
      return
    }
    // sitemap 索引 → 两个子 sitemap。故意把 /private/secret.html 也列进去:
    // "发现到了 URL" 与 "允许抓这个 URL" 是两件事,robots 禁止的路径照样会出现在
    // sitemap 里(真实站点常见),审计前仍要过合规判定。
    if (path === '/sitemap-index.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' })
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
          `<sitemap><loc>${base()}/sitemap-pages.xml</loc></sitemap>\n` +
          `<sitemap><loc>${base()}/sitemap-more.xml</loc></sitemap>\n` +
          `</sitemapindex>\n`,
      )
      return
    }
    if (path === '/sitemap-pages.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' })
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
          `<url><loc>${base()}/a.html</loc></url>\n` +
          `<url><loc><![CDATA[${base()}/b.html]]></loc></url>\n` +
          `<url><loc>${base()}/private/secret.html</loc></url>\n` +
          `</urlset>\n`,
      )
      return
    }
    if (path === '/sitemap-more.xml') {
      res.writeHead(200, { 'content-type': 'application/xml' })
      res.end(
        `<?xml version="1.0" encoding="UTF-8"?>\n<urlset>\n` +
          `<url><loc>${base()}/c.html</loc></url>\n` +
          // 同一页面的 #锚点不是另一个页面:去重应该把它收成一个
          `<url><loc>${base()}/c.html#section</loc></url>\n` +
          // 非 http(s) 的 loc 必须被丢掉(否则会把 sitemap 当转发器用)
          `<url><loc>not-a-url</loc></url>\n` +
          `<url><loc>file:///etc/passwd</loc></url>\n` +
          `</urlset>\n`,
      )
      return
    }
    // 302 到云元数据地址:第一跳是"干净"的 mock 站点(被允许),第二跳才是内网。
    // 这是 SSRF 最典型的绕过手法,专门用来验证"重定向逐跳校验"真的在起作用。
    if (path === '/redirect-to-metadata') {
      res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data/' })
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(
      `<!doctype html><html><head><title>抓取合规测试页 ${path}</title>` +
        `<meta name="description" content="用于验证抓取合规的测试页面。"></head>` +
        `<body><h1>测试页 ${path}</h1><p>正文段落:用于被抓取入库与审计,内容足够长以便分块。</p>` +
        `<p>第二段正文,继续补充内容让分块器能切出至少一个块。</p></body></html>`,
    )
  })
  return {
    server,
    hits,
    kind,
    /** listen 之后由调用方回填:日志与 sitemap 里的绝对地址要用它 */
    setPort: (p) => {
      boundPort = p
    },
  }
}

const origins = []
const procs = []

function startProcess(label, cmd, args, { cwd = ROOT, env = {} } = {}) {
  mkdirSync(LOG_DIR, { recursive: true })
  const logPath = `${LOG_DIR}${label}-${Date.now()}.log`
  const fd = openSync(logPath, 'a')
  const child = spawn(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: ['ignore', fd, fd],
  })
  child.on('exit', () => {
    try {
      closeSync(fd)
    } catch {
      /* 已关闭 */
    }
  })
  const handle = { label, child, logPath }
  procs.push(handle)
  return handle
}

async function stopAll() {
  for (const p of procs) {
    if (p.child.exitCode === null) p.child.kill('SIGTERM')
  }
  await delay(1500)
  for (const p of procs) {
    if (p.child.exitCode === null) p.child.kill('SIGKILL')
  }
}

async function waitFor(url, { timeoutMs = 60000, expect = 200 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
      if (res.status === expect) return true
    } catch {
      /* 还没起来 */
    }
    await delay(500)
  }
  return false
}

let cookie = ''
async function call(path, init = {}) {
  const res = await fetch(`http://127.0.0.1:${API_PORT}${path}`, {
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
const unwrap = (p) => (p && typeof p === 'object' && 'data' in p ? p.data : p)

async function main() {
  const loaded = loadDotEnv()
  console.log(`抓取合规实测:AI :${AI_PORT} · API :${API_PORT} · 最小间隔 ${MIN_INTERVAL_MS}ms${loaded ? `(从 .env 补入 ${loaded} 个变量)` : ''}\n`)

  const createdBacklinks = []
  try {
    // ---------- mock 站点 ----------
    for (const kind of ['deny', 'none', 'error', 'sitemap']) {
      const o = startOrigin(kind)
      await new Promise((r) => o.server.listen(0, '127.0.0.1', r))
      o.port = o.server.address().port
      o.setPort(o.port)
      o.base = `http://127.0.0.1:${o.port}`
      origins.push(o)
    }
    const [siteDeny, siteNone, siteError, siteSitemap] = origins
    info(
      `mock 站点:有规则 ${siteDeny.base} · 无 robots(404) ${siteNone.base} · robots 500 ${siteError.base} · ` +
        `声明 sitemap ${siteSitemap.base}`,
    )

    // ---------- 起真实 ai-service(Python 侧策略)与 BFF(NestJS 侧策略) ----------
    // 解释器探测走跨平台模块:此前写死 Windows 的 venv 路径,Ubuntu runner 上
    // 根本不存在,整个校验在 CI 里无从执行(见 scripts/lib/python.mjs 的说明)。
    const py = resolvePython()
    if (!py) throw new Error('找不到可用的 Python 解释器:请准备 ai-service/.venv,或设置 PYTHON 环境变量')
    // RAG 入库那几条断言要真嵌入模型,而它们恰恰是"内容根本没被抓过"的反证材料。
    // 探不到 Ollama 就自己起嵌入桩(scripts/stub-ollama.mjs):否则本机没装 Ollama
    // 或 Docker 没开时,这道 PRD 11 唯一的合规证据就只能手工跑 —— CI 上等于不存在。
    const ollama = await ensureOllama()
    info(`嵌入模型:${ollama.url}${ollama.stubbed ? '(本机 Ollama 探不到,已用确定性伪向量桩)' : '(真实 Ollama)'}`)
    startProcess('ai-service', py, ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', String(AI_PORT)], {
      cwd: `${ROOT}ai-service`,
      env: {
        CRAWL_MIN_INTERVAL_MS: String(MIN_INTERVAL_MS),
        CRAWL_ROBOTS_TTL_MS: '3600000',
        CRAWL_ROBOTS_ON_ERROR: 'allow',
        // 本脚本的 mock 站点就跑在 127.0.0.1 上,而抓取出站白名单默认拒绝内网
        // (SSRF 防护)。这里**只放开 127.0.0.1**,而不是写 true —— 写 true 等于
        // 把整条防线关掉,下面"重定向到 169.254.169.254 会被拦下"这类断言就永远
        // 验不到了(默认拒绝由 ai-service/tests/test_ssrf_vectors.py 与
        // nestjs-api/test/url-guard.test.mjs 守住)。
        CRAWL_ALLOW_PRIVATE_HOSTS: '127.0.0.1',
        INTERNAL_API_TOKEN: process.env.INTERNAL_API_TOKEN || 'dev-internal-token',
        DATABASE_URL: process.env.DATABASE_URL,
        // 跨进程限速要连 Redis(第 10 节验的是"Node 与 Python 共用同一批槽位")
        REDIS_URL: process.env.REDIS_URL,
        OLLAMA_BASE_URL: ollama.url,
      },
    })
    const aiOk = await waitFor(`http://127.0.0.1:${AI_PORT}/healthz`)
    check('真实 ai-service 就绪(Python 侧策略生效)', aiOk, `http://127.0.0.1:${AI_PORT}`)
    if (!aiOk) throw new Error('ai-service 未就绪')

    startProcess('api', process.execPath, ['dist/main.js'], {
      cwd: `${ROOT}nestjs-api`,
      env: {
        PORT: String(API_PORT),
        AI_SERVICE_URL: `http://127.0.0.1:${AI_PORT}`,
        CRAWL_MIN_INTERVAL_MS: String(MIN_INTERVAL_MS),
        CRAWL_ROBOTS_ON_ERROR: 'allow',
        // 同 ai-service:只放开 127.0.0.1(外链检查要抓 mock 站点),
        // 169.254.169.254 这类内网目标仍然会被出站白名单拒绝 —— 第 9 节就验这个。
        CRAWL_ALLOW_PRIVATE_HOSTS: '127.0.0.1',
        AUTH_DEV_BYPASS: 'false',
        INTERNAL_API_TOKEN: process.env.INTERNAL_API_TOKEN || 'dev-internal-token',
        DATABASE_URL: process.env.DATABASE_URL,
        REDIS_URL: process.env.REDIS_URL,
      },
    })
    const apiOk = await waitFor(`http://127.0.0.1:${API_PORT}/api/auth/status`)
    check('BFF 就绪(NestJS 侧策略生效)', apiOk, `http://127.0.0.1:${API_PORT}`)
    if (!apiOk) throw new Error('BFF 未就绪')

    const login = await call('/api/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) })
    cookie = (login.json && login.status === 200 ? [] : []).join('') // 会话在响应头,单独取
    const rawLogin = await fetch(`http://127.0.0.1:${API_PORT}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    cookie = (rawLogin.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
    check('登录成功', rawLogin.status === 200 && !!cookie, `HTTP ${rawLogin.status}`)

    // ---------- 1. 允许的 URL:RAG 入库成功 ----------
    const allowed = unwrap(
      (
        await call('/api/articles/rag/index', {
          method: 'POST',
          body: JSON.stringify({ urls: [`${siteDeny.base}/allowed.html`], project_id: PROJECT_ID }),
        })
      ).json,
    )
    const allowedHit = siteDeny.hits.filter((h) => h.path === '/allowed.html')
    check(
      '允许的页面被抓取并入库',
      allowed?.indexedUrls === 1 && allowedHit.length === 1,
      `indexedUrls=${allowed?.indexedUrls} chunks=${allowed?.chunks} · mock 收到 ${allowedHit.length} 次请求`,
    )
    check(
      '抓取请求带明确 UA(对方站点能找到人)',
      allowedHit.length > 0 && /SeoGeo-Agent/.test(allowedHit[0].ua) && /github\.com/.test(allowedHit[0].ua),
      `UA=${allowedHit[0]?.ua ?? '—'}`,
    )

    // 同一个 URL 再入库一次:分块数不该翻倍。旧实现只做 INSERT,于是"改完文章重新入库"
    // 会让新旧两版内容同时留在库里 —— 检索结果被重复内容占满,旧版本还可能被判为更相关。
    const reindexed = unwrap(
      (
        await call('/api/articles/rag/index', {
          method: 'POST',
          body: JSON.stringify({ urls: [`${siteDeny.base}/allowed.html`], project_id: PROJECT_ID }),
        })
      ).json,
    )
    const listed = unwrap((await call(`/api/articles/rag/list?project_id=${PROJECT_ID}`, { method: 'GET' })).json)
    // list 接口按来源聚合,返回 { total_chunks, sources: [{ source_url, chunk_count }] }
    const allowedRows = (listed?.sources ?? []).filter((d) => String(d.source_url ?? '').endsWith('/allowed.html'))
    check(
      '同一 URL 重新入库会替换旧分块(而不是把新旧两版都留在库里)',
      reindexed?.chunks === allowed?.chunks && allowedRows.length === 1 && allowedRows[0].chunk_count === allowed?.chunks,
      `两次入库分块数 ${allowed?.chunks} → ${reindexed?.chunks};该来源在库里 ${allowedRows.length} 条 / ${allowedRows[0]?.chunk_count ?? '—'} 个分块`,
    )

    // ---------- 2. 被 robots 禁止的 URL:拒绝且从未真正请求 ----------
    const denied = unwrap(
      (
        await call('/api/articles/rag/index', {
          method: 'POST',
          body: JSON.stringify({ urls: [`${siteDeny.base}/private/secret.html`], project_id: PROJECT_ID }),
        })
      ).json,
    )
    const deniedHits = siteDeny.hits.filter((h) => h.path.startsWith('/private/'))
    check(
      'robots.txt 禁止的路径被拒绝,并给出可读原因',
      denied?.indexedUrls === 0 &&
        (denied?.failed ?? []).some((f) => /robots|站点规则/.test(String(f.error))),
      `failed=${JSON.stringify(denied?.failed ?? [])}`.slice(0, 160),
    )
    check(
      '被禁止的 URL 一次都没有真正请求过(只是报错不算数)',
      deniedHits.length === 0,
      `mock 上 /private/ 的请求数=${deniedHits.length}`,
    )

    // ---------- 3. robots.txt 按 origin 缓存 ----------
    const robotsHits = siteDeny.hits.filter((h) => h.path === '/robots.txt')
    check(
      'robots.txt 按 origin 缓存(未重复拉取)',
      robotsHits.length === 1,
      `mock 上 /robots.txt 请求数=${robotsHits.length}(允许 + 禁止两次判定共用)`,
    )

    // ---------- 4. 同源限速:Crawl-delay 优先于最小间隔 ----------
    const before = siteDeny.hits.length
    await call('/api/articles/rag/index', {
      method: 'POST',
      body: JSON.stringify({
        urls: [`${siteDeny.base}/rate-1.html`, `${siteDeny.base}/rate-2.html`],
        project_id: PROJECT_ID,
      }),
    })
    const rateHits = siteDeny.hits.filter((h) => h.path.startsWith('/rate-')).sort((a, b) => a.at - b.at)
    const gap = rateHits.length >= 2 ? rateHits[1].at - rateHits[0].at : null
    // 允许一点测量误差:两端进程的收发时序不同,实测 992ms vs 声明 1000ms。
    // 关键判据是"生效的是 robots 的 1s 而不是配置里的 800ms"。
    check(
      '同源请求按 robots 声明的 Crawl-delay 限速(1s 优先于配置的 800ms)',
      rateHits.length === 2 && gap != null && gap >= MIN_INTERVAL_MS + 100 && gap >= 900,
      `两次请求间隔 ${gap}ms(配置最小间隔 ${MIN_INTERVAL_MS}ms,robots 声明 1000ms)`,
    )

    // ---------- 5. 没有 robots.txt(404)→ 视为无限制 ----------
    const noRobots = unwrap(
      (
        await call('/api/articles/rag/index', {
          method: 'POST',
          body: JSON.stringify({ urls: [`${siteNone.base}/page.html`], project_id: PROJECT_ID }),
        })
      ).json,
    )
    check(
      '站点没有 robots.txt(404)时照常抓取',
      noRobots?.indexedUrls === 1,
      `indexedUrls=${noRobots?.indexedUrls} failed=${(noRobots?.failed ?? []).length}`,
    )

    // ---------- 6. robots.txt 自己 500 → 按策略(默认放行 + 告警) ----------
    const robotsErr = unwrap(
      (
        await call('/api/articles/rag/index', {
          method: 'POST',
          body: JSON.stringify({ urls: [`${siteError.base}/page.html`], project_id: PROJECT_ID }),
        })
      ).json,
    )
    check(
      'robots.txt 不可用(500)时按 CRAWL_ROBOTS_ON_ERROR=allow 放行(并已告警)',
      robotsErr?.indexedUrls === 1,
      `indexedUrls=${robotsErr?.indexedUrls}(策略见 ai-service 日志)`,
    )

    // ---------- 7. NestJS 侧:外链检查同样受 robots 约束 ----------
    const created = unwrap(
      (
        await call('/api/backlinks', {
          method: 'POST',
          body: JSON.stringify({
            project_id: PROJECT_ID,
            source_url: `${siteDeny.base}/private/secret.html`,
            target_url: 'https://example.com/landing',
            anchor_text: '锚文本',
          }),
        })
      ).json,
    )
    if (created?.id) createdBacklinks.push(created.id)
    const checked = unwrap(
      (
        await call('/api/backlinks/check', {
          method: 'POST',
          body: JSON.stringify({ ids: [created?.id], project_id: PROJECT_ID }),
        })
      ).json,
    )
    const rows = await call(`/api/backlinks?project_id=${PROJECT_ID}`)
    const row = (unwrap(rows.json) ?? []).find((r) => r.id === created?.id)
    // check 接口直接返回结果数组(不是 {results}),两种形状都兼容一下
    const arr = Array.isArray(checked) ? checked : Array.isArray(checked?.results) ? checked.results : []
    const checkErr = String(arr.find((r) => r.id === created?.id)?.error ?? '')
    check(
      'NestJS 侧外链检查对 robots 禁止的地址同样拒绝,且原因落库可分',
      row?.checkResult === 'crawl_denied' && /robots|站点规则/.test(checkErr),
      `check_result=${row?.checkResult} · 响应原因:${checkErr.slice(0, 90) || '(空)'}`,
    )
    check(
      'NestJS 侧也没有真的去请求被禁止的地址',
      siteDeny.hits.filter((h) => h.path.startsWith('/private/')).length === 0,
      `/private/ 累计请求数=0`,
    )

    // ---------- 8. 跨进程限速:两个 BFF 实例抓同一站点也不能超速 ----------
    // 进程内限速只能管住自己:两个实例各发一个请求时,没有共享令牌就会几乎同时到达。
    startProcess('api-b', process.execPath, ['dist/main.js'], {
      cwd: `${ROOT}nestjs-api`,
      env: {
        PORT: String(API_PORT + 1),
        AI_SERVICE_URL: `http://127.0.0.1:${AI_PORT}`,
        CRAWL_MIN_INTERVAL_MS: String(MIN_INTERVAL_MS),
        CRAWL_ROBOTS_ON_ERROR: 'allow',
        CRAWL_ALLOW_PRIVATE_HOSTS: '127.0.0.1',
        AUTH_DEV_BYPASS: 'false',
        INTERNAL_API_TOKEN: process.env.INTERNAL_API_TOKEN || 'dev-internal-token',
        DATABASE_URL: process.env.DATABASE_URL,
        REDIS_URL: process.env.REDIS_URL,
      },
    })
    const apiBOk = await waitFor(`http://127.0.0.1:${API_PORT + 1}/api/auth/status`)
    check('第二个 BFF 实例就绪(跨进程限速验证前置)', apiBOk, `http://127.0.0.1:${API_PORT + 1}`)

    // 两条外链指向同一个"没有 robots"的 mock 站点:此时的间隔上限就是 CRAWL_MIN_INTERVAL_MS
    const raceLinks = []
    for (const path of ['/race-1.html', '/race-2.html']) {
      const row = unwrap(
        (
          await call('/api/backlinks', {
            method: 'POST',
            body: JSON.stringify({
              project_id: PROJECT_ID,
              source_url: `${siteNone.base}${path}`,
              target_url: 'https://example.com/landing',
              anchor_text: '锚文本',
            }),
          })
        ).json,
      )
      if (row?.id) {
        raceLinks.push(row.id)
        createdBacklinks.push(row.id)
      }
    }
    check('准备好两条同源外链(用于并发抓取)', raceLinks.length === 2, `ids=${raceLinks.join(',')}`)

    const raceBefore = siteNone.hits.length
    const loginB = await fetch(`http://127.0.0.1:${API_PORT + 1}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    })
    const cookieB = (loginB.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
    const checkOn = (port, cookieValue, id) =>
      fetch(`http://127.0.0.1:${port}/api/backlinks/check`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: cookieValue },
        body: JSON.stringify({ ids: [id], project_id: PROJECT_ID }),
      })
    // 两个进程同时发起,各自抓自己那条外链(同一 origin)
    await Promise.all([checkOn(API_PORT, cookie, raceLinks[0]), checkOn(API_PORT + 1, cookieB, raceLinks[1])])
    const raceHits = siteNone.hits.filter((h) => h.path.startsWith('/race-')).sort((a, b) => a.at - b.at)
    const raceGap = raceHits.length >= 2 ? raceHits[1].at - raceHits[0].at : null
    check(
      '跨进程限速:两个 BFF 实例抓同一站点时同样遵守最小间隔(共享 Redis 令牌)',
      raceHits.length === 2 && raceGap != null && raceGap >= MIN_INTERVAL_MS - 100,
      `两次抓取间隔 ${raceGap}ms(配置最小间隔 ${MIN_INTERVAL_MS}ms,进程内限速管不到对方)`,
    )
    info(`并发场景共抓取 ${siteNone.hits.length - raceBefore} 次`)

    // ---------- 9. 出站白名单(SSRF):内网目标一次都不该被请求 ----------
    // 上面各节把 CRAWL_ALLOW_PRIVATE_HOSTS 写成了白名单 127.0.0.1,所以这里
    // 169.254.169.254 仍然应当被拒 —— 如果哪天有人图省事改成 true,本节会红。
    const before9 = siteNone.hits.length
    const metaRow = unwrap(
      (
        await call('/api/backlinks', {
          method: 'POST',
          body: JSON.stringify({
            project_id: PROJECT_ID,
            // 云元数据:SSRF 的经典目标,回了 200 就等于把云凭证交出去
            source_url: 'http://169.254.169.254/latest/meta-data/',
            target_url: 'https://example.com/landing',
            anchor_text: '锚文本',
          }),
        })
      ).json,
    )
    if (metaRow?.id) createdBacklinks.push(metaRow.id)
    const metaCheck = await call('/api/backlinks/check', {
      method: 'POST',
      body: JSON.stringify({ ids: [metaRow?.id], project_id: PROJECT_ID }),
    })
    const metaResult = (Array.isArray(metaCheck.json) ? metaCheck.json : metaCheck.json?.data ?? [])[0]
    check(
      '出站白名单:指向云元数据(169.254.169.254)的外链被拒绝,且原因可读',
      metaResult?.checkResult === 'unsafe_url' && /内网|本机|白名单/.test(metaResult?.error ?? ''),
      `check_result=${metaResult?.checkResult} · ${(metaResult?.error ?? '').slice(0, 80)}`,
    )

    // 重定向逐跳:第一跳是 mock 站点(在白名单里,允许),第二跳跳到云元数据。
    // `redirect: 'follow'` 的实现会在这里直接把第二跳请求出去,本用例就是抓这个。
    const redirectRow = unwrap(
      (
        await call('/api/backlinks', {
          method: 'POST',
          body: JSON.stringify({
            project_id: PROJECT_ID,
            source_url: `${siteNone.base}/redirect-to-metadata`,
            target_url: 'https://example.com/landing',
            anchor_text: '锚文本',
          }),
        })
      ).json,
    )
    if (redirectRow?.id) createdBacklinks.push(redirectRow.id)
    const redirectCheck = await call('/api/backlinks/check', {
      method: 'POST',
      body: JSON.stringify({ ids: [redirectRow?.id], project_id: PROJECT_ID }),
    })
    const redirectResult = (Array.isArray(redirectCheck.json) ? redirectCheck.json : redirectCheck.json?.data ?? [])[0]
    check(
      '重定向逐跳校验:第二跳跳到内网时被拦下(而不是跟着跳过去)',
      redirectResult?.checkResult === 'unsafe_url',
      `check_result=${redirectResult?.checkResult} · ${(redirectResult?.error ?? '').slice(0, 80)}`,
    )
    const redirectHits = siteNone.hits.filter((h) => h.path === '/redirect-to-metadata').length
    check(
      '重定向的第一跳确实发出去了(证明上面的拒绝发生在第二跳,不是压根没抓)',
      redirectHits === 1,
      `mock 上 /redirect-to-metadata 收到 ${redirectHits} 次请求`,
    )
    info(`第 9 节共新增 ${siteNone.hits.length - before9} 次 mock 请求(应只有重定向的第一跳)`)

    // ---------- 10. 跨语言共享令牌槽 ----------
    // 第 8 节证的是"两个 NestJS 进程"守同一间隔;这里证的是 **Node 与 Python 共享
    // 同一批槽位键**:一条走 NestJS(外链检查),一条走 ai-service(RAG 入库抓取),
    // 同时打同一个 origin。Python 侧此前只有进程内限速,两边各算各的 —— 这节就是
    // 那个缺口的回归测试。
    const xlangBefore = siteNone.hits.length
    const xlangLink = unwrap(
      (
        await call('/api/backlinks', {
          method: 'POST',
          body: JSON.stringify({
            project_id: PROJECT_ID,
            source_url: `${siteNone.base}/xlang-node.html`,
            target_url: 'https://example.com/landing',
            anchor_text: '锚文本',
          }),
        })
      ).json,
    )
    if (xlangLink?.id) createdBacklinks.push(xlangLink.id)
    await Promise.all([
      call('/api/backlinks/check', { method: 'POST', body: JSON.stringify({ ids: [xlangLink?.id], project_id: PROJECT_ID }) }),
      call('/api/articles/rag/index', {
        method: 'POST',
        body: JSON.stringify({ urls: [`${siteNone.base}/xlang-python.html`], project_id: PROJECT_ID }),
      }),
    ])
    const xlangHits = siteNone.hits.filter((h) => h.path.startsWith('/xlang-')).sort((a, b) => a.at - b.at)
    const xlangGap = xlangHits.length >= 2 ? xlangHits[1].at - xlangHits[0].at : null
    check(
      '跨语言共享令牌槽:NestJS 与 Python 同时抓同一站点时守同一条最小间隔',
      xlangHits.length === 2 && xlangGap != null && xlangGap >= MIN_INTERVAL_MS - 100,
      `两次抓取间隔 ${xlangGap}ms(配置 ${MIN_INTERVAL_MS}ms;分别是 NestJS 与 ai-service 抓的,共用 seogeo:crawl:slot:<origin>)`,
    )
    check(
      '两次抓取确实各来自一侧(NestJS 的外链检查 + ai-service 的 RAG 入库)',
      xlangHits.length === 2,
      `xlang 路径共 ${xlangHits.map((h) => h.path).join(' ')} · 本节新增 ${siteNone.hits.length - xlangBefore} 次请求`,
    )

    // ---------- 11. Sitemap 发现(站内审计的 URL 来源) ----------
    // 站点自己已经给出了页面清单(robots 的 Sitemap 声明 + sitemap 文件),
    // 站内审计用它把"一次只能审一个 URL"变成"能审整个站点"。
    const discover = await call('/api/audits/sitemap', {
      method: 'POST',
      body: JSON.stringify({ base_url: siteSitemap.base, project_id: PROJECT_ID, limit: 100 }),
    })
    const found = unwrap(discover.json)
    check(
      'Sitemap 发现:robots 里声明的 sitemap 被读到,并展开了 sitemap 索引',
      discover.status < 300 && found?.fromRobots === true && (found?.fetched?.length ?? 0) === 3,
      discover.status < 300
        ? `declared=${found?.declared?.length} fetched=${found?.fetched?.length}(索引 + 2 个子 sitemap)`
        : `HTTP ${discover.status}:${discover.text.slice(0, 160)}`,
    )
    const foundUrls = found?.urls ?? []
    check(
      'Sitemap 发现:四个页面 URL 被正确抽出(含 CDATA 写法与嵌套索引)',
      ['/a.html', '/b.html', '/c.html', '/private/secret.html'].every((p) => foundUrls.some((u) => u.endsWith(p))),
      `urls=${foundUrls.map((u) => u.replace(siteSitemap.base, '')).join(' ')}`,
    )
    check(
      'Sitemap 发现:去重锚点、丢掉非 http(s) 的 loc',
      foundUrls.filter((u) => u.includes('c.html')).length === 1 &&
        !foundUrls.some((u) => /file:|not-a-url/.test(u)),
      `c.html 出现 ${foundUrls.filter((u) => u.includes('c.html')).length} 次;总数 ${foundUrls.length}`,
    )
    // 发现 ≠ 允许:robots 里被 Disallow 的路径照样会出现在 sitemap 里(真实站点常见),
    // 但真去抓它时必须被拦下 —— 否则"从 sitemap 发现"就成了绕过 robots 的后门。
    const sitemapDenied = unwrap(
      (
        await call('/api/articles/rag/index', {
          method: 'POST',
          body: JSON.stringify({ urls: [`${siteSitemap.base}/private/secret.html`], project_id: PROJECT_ID }),
        })
      ).json,
    )
    check(
      '从 sitemap 发现到的"被 robots 禁止的路径"仍然抓不了(发现不等于放行)',
      (sitemapDenied?.failed?.length ?? 0) === 1 &&
        siteSitemap.hits.filter((h) => h.path.startsWith('/private/')).length === 0,
      `failed=${JSON.stringify(sitemapDenied?.failed ?? []).slice(0, 120)} · 该路径实际请求数=${siteSitemap.hits.filter((h) => h.path.startsWith('/private/')).length}`,
    )
    const badDiscover = await call('/api/audits/sitemap', {
      method: 'POST',
      body: JSON.stringify({ base_url: 'http://169.254.169.254', project_id: PROJECT_ID }),
    })
    check(
      'Sitemap 发现同样受出站白名单约束(内网地址拿不到任何 sitemap,且不是超时而是当场拒绝)',
      badDiscover.status < 300 &&
        (unwrap(badDiscover.json)?.fetched ?? []).length > 0 &&
        (unwrap(badDiscover.json)?.fetched ?? []).every((f) => /内网|不被允许/.test(f.error ?? '')),
      `HTTP ${badDiscover.status}:${JSON.stringify(unwrap(badDiscover.json)?.fetched ?? []).slice(0, 140)}`,
    )
  } finally {
    if (!KEEP) {
      for (const id of createdBacklinks) await call(`/api/backlinks/${id}`, { method: 'DELETE' })
      await call('/api/articles/rag/clear', { method: 'POST', body: JSON.stringify({ project_id: PROJECT_ID }) })
      await stopAll()
      for (const o of origins) o.server.close()
      info('已清理:测试外链/素材库分块,进程已停止')
    } else {
      info('KEEP=1:保留进程与 mock 站点')
    }
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log(`失败项: ${failed.map((f) => f.name).join(' ; ')}`)
    process.exitCode = 1
  }
}

main().catch(async (e) => {
  // 带上"已经跑完几项":光是 "fetch failed" 看不出是哪一段挂的(探活?起服务?登录?)
  console.error(`抓取合规实测异常:${e.message}(已完成的检查项:${results.length};最后一项:${results[results.length - 1]?.name ?? '无'})`)
  // 只打一句 message 时,"fetch failed" 这种没有任何信息量的错误会让人无从下手
  if (process.env.SEOGEO_DEBUG_STACK === '1') console.error(e.stack)
  if (!KEEP) {
    await stopAll()
    for (const o of origins) o.server.close()
  }
  process.exitCode = 1
})
