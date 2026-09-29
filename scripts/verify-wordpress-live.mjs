/**
 * 真实 WordPress 联调(PRD v2.0「CMS 发布」)。
 *
 * 为什么要真站点:此前只用 mock 验过发布器,而 mock 会"配合"我们的实现 ——
 * 真实 WordPress 有三件 mock 永远不会暴露的事:
 *   1) 默认安装是朴素固定链接,/wp-json/... 直接 404;
 *   2) 正文要过 wp_kses 过滤,塞进 content 的 <meta>/data-* 未必活得下来;
 *   3) 鉴权必须用「应用密码」,账号密码走 Basic Auth 会被拒。
 *
 * 前置(容器已在跑;见本文件末尾的启动命令注释):
 *   - WordPress: http://localhost:8081(容器 seogeo-wp)
 *   - MySQL:     seogeo-wp-db
 *   - BFF:       http://127.0.0.1:3000(需要真实或桩 ai-service 均可)
 *
 * 用法:
 *   node scripts/verify-wordpress-live.mjs            # 跑完清理(删除测试文章与 WP 站点配置)
 *   KEEP=1 node scripts/verify-wordpress-live.mjs     # 保留现场
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const base = process.env.API_BASE || 'http://127.0.0.1:3000'
const WP = (process.env.WP_BASE || 'http://localhost:8081').replace(/\/+$/, '')
const WP_USER = process.env.WP_USER || 'seogeo'
const WP_PASS = process.env.WP_PASSWORD || 'SeoGeo-Wp-2026'
const email = process.env.SEOGEO_EMAIL || 'admin@user.com'
const password = process.env.SEOGEO_PASSWORD || '12345678'
const PROJECT_ID = Number(process.env.SEOGEO_PROJECT_ID || 1)
const KEEP = process.env.KEEP === '1'
const CACHE_DIR = fileURLToPath(new URL('../.tmp-wp/', import.meta.url))
const CACHE_FILE = `${CACHE_DIR}app-password.txt`

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}
function info(msg) {
  console.log(`      ${msg}`)
}

let cookie = ''
/** 本次创建的本地/远端资源:必须保证任何退出路径(含抛异常)都清掉 */
const created = { sites: [], articles: [], wpPosts: [] }
let restCtx = null
let basicAuthHeader = null

async function cleanupCreated() {
  if (KEEP) {
    info('KEEP=1:保留现场(WordPress 站点、发布目标、文章)')
    return
  }
  const failures = []
  for (const id of created.sites) {
    const res = await call(`/api/cms/sites/${id}?project_id=${PROJECT_ID}`, { method: 'DELETE' })
    if (res.status >= 300) failures.push(`发布目标 #${id}(HTTP ${res.status})`)
  }
  for (const id of created.articles) {
    const res = await call(`/api/articles/${id}`, { method: 'DELETE' })
    if (res.status >= 300) failures.push(`文章 #${id}(HTTP ${res.status})`)
  }
  if (restCtx && basicAuthHeader) {
    for (const id of created.wpPosts.filter(Boolean)) {
      const res = await fetch(restUrl(restCtx, `/wp/v2/posts/${id}`, { force: 'true' }), {
        method: 'DELETE',
        headers: { Authorization: basicAuthHeader },
      })
      if (res.status >= 300 && res.status !== 404) failures.push(`WP post ${id}(HTTP ${res.status})`)
    }
  }
  // 清理结果本身也要校验:之前脚本抛异常退出时清理压根没跑,库里留了一篇文章没人发现
  if (failures.length > 0) {
    info(`⚠️ 清理未完成:${failures.join('、')}(需要手工删除)`)
  } else {
    info('已清理:BFF 的发布目标/文章与 WordPress 侧文章')
  }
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
const unwrap = (p) => (p && typeof p === 'object' && 'data' in p ? p.data : p)

// ---------- WordPress 侧:朴素固定链接与 Cookie 登录 ----------

/**
 * 探测该站点 REST 的可用入口。
 * 判定标准必须是**内容**:实测这个配置下 /wp-json/ 会返回 200 + text/html
 * (WordPress 拿 404 页面回的),只看状态码会把 HTML 当成 REST 索引,
 * 后面一路报 `Unexpected token '<'`。
 */
async function wpRestBase() {
  try {
    const res = await fetch(`${WP}/wp-json/`, { signal: AbortSignal.timeout(10000) })
    const ct = res.headers.get('content-type') ?? ''
    if (res.status === 200 && ct.includes('application/json')) {
      const body = await res.text()
      if (body.includes('"namespaces"') || body.includes('"routes"')) return { base: `${WP}/wp-json`, pretty: true }
    }
  } catch {
    /* 落到朴素模式 */
  }
  try {
    const plain = await fetch(`${WP}/?rest_route=/`, { signal: AbortSignal.timeout(10000) })
    if (plain.status === 200) return { base: `${WP}/?rest_route=`, pretty: false }
  } catch {
    /* 都不通 */
  }
  return { base: null, pretty: false }
}

function restUrl(rest, route, params) {
  const query = params
    ? Object.entries(params)
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('&')
    : ''
  return rest.pretty
    ? `${rest.base}${route}${query ? `?${query}` : ''}`
    : `${rest.base}${route}${query ? `&${query}` : ''}`
}

/** 用账号密码登录后台拿 Cookie(应用密码得先登录后台才能创建) */
async function wpLogin() {
  const jar = new Map()
  const save = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const kv = c.split(';')[0]
      const i = kv.indexOf('=')
      if (i > 0) jar.set(kv.slice(0, i), kv.slice(i + 1))
    }
  }
  const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ')

  // 先取一次 test cookie(WordPress 登录要求)
  save(await fetch(`${WP}/wp-login.php`, { redirect: 'manual' }))
  const res = await fetch(`${WP}/wp-login.php`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookieHeader() },
    body: new URLSearchParams({
      log: WP_USER,
      pwd: WP_PASS,
      'wp-submit': 'Log In',
      redirect_to: `${WP}/wp-admin/`,
      testcookie: '1',
    }),
    redirect: 'manual',
  })
  save(res)
  const loggedIn = [...jar.keys()].some((k) => k.startsWith('wordpress_logged_in'))
  return { jar, cookieHeader, loggedIn }
}

/** 通过「授权应用」流程创建应用密码(等价于用户在个人资料页点生成) */
async function createApplicationPassword(session) {
  const page = await fetch(`${WP}/wp-admin/authorize-application.php?app_name=seogeo-agent`, {
    headers: { cookie: session.cookieHeader() },
  })
  const html = await page.text()
  const nonce = /name="_wpnonce"\s+value="([^"]+)"/.exec(html)?.[1]
  if (!nonce) return { ok: false, reason: `授权页没拿到 nonce(HTTP ${page.status})` }

  const res = await fetch(`${WP}/wp-admin/authorize-application.php`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: session.cookieHeader() },
    body: new URLSearchParams({
      _wpnonce: nonce,
      app_name: 'seogeo-agent',
      app_id: '',
      success_url: `${WP}/wp-admin/`,
    }),
    redirect: 'manual',
  })
  const out = await res.text()
  // 应用密码形如 "abcd EFGH ijkl MNOP qrst UVWX"(6 组 4 位)
  const pwd = /\b([A-Za-z0-9]{4}(?:\s[A-Za-z0-9]{4}){5})\b/.exec(out)?.[1]
  if (pwd) return { ok: true, password: pwd.replace(/\s+/g, ' ').trim() }
  return { ok: false, reason: `未在响应里找到应用密码(HTTP ${res.status})` }
}

async function ensureApplicationPassword(rest) {
  mkdirSync(CACHE_DIR, { recursive: true })
  if (existsSync(CACHE_FILE)) {
    const saved = readFileSync(CACHE_FILE, 'utf8').trim()
    if (saved) {
      const probe = await fetch(restUrl(rest, '/wp/v2/users/me'), {
        headers: { Authorization: `Basic ${Buffer.from(`${WP_USER}:${saved}`).toString('base64')}` },
      })
      if (probe.status === 200) return { password: saved, reused: true }
    }
  }
  const session = await wpLogin()
  if (!session.loggedIn) return { password: null, reason: '登录后台失败(检查账号密码)' }
  const created = await createApplicationPassword(session)
  if (!created.ok) return { password: null, reason: created.reason }
  writeFileSync(CACHE_FILE, created.password, 'utf8')
  return { password: created.password, reused: false }
}

async function main() {
  // ---------- 0. 先确认 BFF 在跑 ----------
  // 少了这一步,后面会在登录处报一个没有信息量的 "fetch failed"
  try {
    const status = await fetch(`${base}/api/auth/status`, { signal: AbortSignal.timeout(8000) })
    if (status.status !== 200) throw new Error(`HTTP ${status.status}`)
  } catch (e) {
    check(
      'BFF 可达',
      false,
      `${base} 连不上(${e instanceof Error ? e.message : String(e)});先启动 API(node dist/main.js),或直接跑 node scripts/ci-local.mjs --wp`,
    )
    process.exitCode = 1
    return
  }

  // ---------- 1. 站点与 REST 入口 ----------
  let home = null
  try {
    const res = await fetch(`${WP}/`, { redirect: 'manual' })
    home = { status: res.status, text: await res.text() }
  } catch (e) {
    check('WordPress 可达', false, `${WP} 连不上:${e instanceof Error ? e.message : String(e)}`)
    process.exitCode = 1
    return
  }
  check('WordPress 可达且已安装', home.status === 200 && !home.text.includes('install.php'), `${WP} → HTTP ${home.status}`)

  const rest = await wpRestBase()
  info(`REST 入口:${rest.base ?? '(none)'} · 漂亮固定链接=${rest.pretty}`)
  check(
    '站点 REST 可用(朴素固定链接下走 ?rest_route=)',
    !!rest.base,
    rest.pretty ? '漂亮固定链接 /wp-json/ 可用' : '默认安装是朴素固定链接,/wp-json/ 404,只能用 ?rest_route=',
  )
  if (!rest.base) {
    process.exitCode = 1
    return
  }

  // ---------- 2. 应用密码 ----------
  const cred = await ensureApplicationPassword(rest)
  check(
    '拿到 WordPress 应用密码(Basic Auth 只认应用密码,不认账号密码)',
    !!cred.password,
    cred.password ? `${cred.reused ? '复用已缓存' : '本次新建'} · ${cred.password.slice(0, 4)}••••••••••••••••` : cred.reason,
  )
  if (!cred.password) {
    process.exitCode = 1
    return
  }
  const basic = `Basic ${Buffer.from(`${WP_USER}:${cred.password}`).toString('base64')}`
  basicAuthHeader = basic
  restCtx = rest
  const me = await fetch(restUrl(rest, '/wp/v2/users/me', { context: 'edit' }), { headers: { Authorization: basic } })
  check('应用密码可用于 REST 鉴权(/users/me)', me.status === 200, `HTTP ${me.status}`)

  // ---------- 3. BFF 侧:配置发布目标并测试连接 ----------
  const raw = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (raw.status !== 200) throw new Error(`登录失败 ${raw.status}`)
  cookie = (raw.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')

  const siteName = `联调 WordPress ${Date.now()}`
  const siteRes = await call('/api/cms/sites', {
    method: 'POST',
    body: JSON.stringify({
      project_id: PROJECT_ID,
      name: siteName,
      kind: 'wordpress',
      base_url: WP,
      username: WP_USER,
      secret: cred.password,
      default_status: 'draft',
      ai_disclosure: 'visible',
    }),
  })
  const site = unwrap(siteRes.json)
  if (!site?.id) throw new Error(`创建发布目标失败 ${siteRes.status}: ${siteRes.text.slice(0, 200)}`)
  const createdSites = [site.id]
  created.sites.push(site.id)
  info(`发布目标 #${site.id} → ${WP}`)

  const testRes = unwrap((await call(`/api/cms/sites/${site.id}/test`, { method: 'POST', body: JSON.stringify({ project_id: PROJECT_ID }) })).json)
  check(
    'BFF「测试连接」通过真实 WordPress 鉴权',
    testRes?.ok === true,
    testRes ? `${testRes.ok ? '✅' : '❌'} ${testRes.message}` : '无响应',
  )

  // ---------- 4. 生成并审核一篇待发布的文章 ----------
  const gen = unwrap(
    (
      await call('/api/articles', {
        method: 'POST',
        body: JSON.stringify({
          keyword: 'wordpress 联调文章',
          outline: {
            title: 'WordPress 联调文章',
            meta_description: '用于验证真实 WordPress 发布与 AI 披露。',
            sections: [{ type: 'h2', text: '发布验证', suggestions: '' }],
          },
          with_rag: false,
          staged: false,
          project_id: PROJECT_ID,
        }),
      })
    ).json,
  )
  const articleId = gen?.article?.id
  if (!articleId) throw new Error('生成文章失败')
  const createdArticles = [articleId]
  created.articles.push(articleId)
  await call(`/api/articles/${articleId}/submit`, { method: 'POST', body: JSON.stringify({}) })
  await call(`/api/articles/${articleId}/approve`, { method: 'POST', body: JSON.stringify({ note: '联调' }) })

  // ---------- 5. 发布到真实 WordPress ----------
  const pub = await call('/api/cms/publish', {
    method: 'POST',
    body: JSON.stringify({ project_id: PROJECT_ID, article_id: articleId, site_id: site.id, status: 'publish' }),
  })
  const pubData = unwrap(pub.json)
  const published = pub.status < 300 && pubData?.remoteId
  check(
    '发布到真实 WordPress 成功(拿到远端 post id)',
    !!published,
    published ? `post_id=${pubData.remoteId} url=${pubData.remoteUrl}` : `HTTP ${pub.status}:${pub.text.slice(0, 160)}`,
  )

  if (published) created.wpPosts.push(pubData.remoteId)

  if (!published) {
    info('发布失败,后续断言无法执行;下面保留现场信息便于定位')
    const failed = results.filter((r) => !r.ok)
    console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
    process.exitCode = 1
    return
  }

  // ---------- 6. 从 WordPress 侧回读,看内容到底被处理成什么 ----------
  const postRes = await fetch(restUrl(rest, `/wp/v2/posts/${pubData.remoteId}`, { context: 'edit' }), {
    headers: { Authorization: basic },
  })
  const post = await postRes.json()
  const rendered = String(post?.content?.rendered ?? '')
  const rawContent = String(post?.content?.raw ?? '')

  check(
    'WordPress 侧确实存在这篇文章',
    postRes.status === 200 && String(post?.id) === String(pubData.remoteId),
    `title="${post?.title?.raw ?? post?.title?.rendered ?? '—'}" status=${post?.status}`,
  )
  info(`远端正文长度:raw=${rawContent.length} rendered=${rendered.length}`)

  const hasVisibleText = rendered.includes('本文由 AI 辅助生成')
  check(
    '可见披露声明在 WordPress 正文里存活(人可读的那一条)',
    hasVisibleText,
    hasVisibleText ? '正文包含「本文由 AI 辅助生成…」' : '正文里找不到披露文案(可能被 wp_kses 过滤)',
  )
  const keptDataAttr = rendered.includes('data-ai-disclosure')
  info(`data-ai-disclosure 属性:${keptDataAttr ? '保留' : '被 WordPress 过滤掉'}`)
  const keptStyle = /style="[^"]*border-left/.test(rendered)
  info(`内联 style(左边框强调):${keptStyle ? '保留' : '被过滤'}`)

  // meta 模式是"塞进正文的 <meta>":WordPress 正文不允许 meta 标签,预期活不下来。
  // 这里实测一下,结论直接决定 meta/jsonld 两种披露方式对 WP 是否可用。
  const pub2 = unwrap(
    (
      await call('/api/cms/publish', {
        method: 'POST',
        body: JSON.stringify({
          project_id: PROJECT_ID,
          article_id: articleId,
          site_id: site.id,
          status: 'draft',
          ai_disclosure: 'meta',
        }),
      })
    ).json,
  )
  const post2Res = await fetch(restUrl(rest, `/wp/v2/posts/${pub2?.remoteId ?? pubData.remoteId}`, { context: 'edit' }), {
    headers: { Authorization: basic },
  })
  const post2 = await post2Res.json()
  const hasMetaTag = String(post2?.content?.raw ?? '').includes('<meta name="ai-generated"')
  check(
    'meta 模式(正文内 <meta>)在 WordPress 上是否存活 —— 结论决定 WP 该用哪种披露',
    hasMetaTag,
    hasMetaTag
      ? '意外存活:WordPress 保留了正文里的 <meta>(仍不建议依赖)'
      : '如预期被 WordPress 丢弃:正文里放 <meta> 不成立,WP 站点应改用可见声明或 post meta 字段',
  )

  if (pub2?.remoteId) created.wpPosts.push(pub2.remoteId)

  // ---------- 7. 清理(统一走 cleanupCreated,异常路径也会执行) ----------
  await cleanupCreated()

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log(`失败项: ${failed.map((f) => f.name).join(' ; ')}`)
    process.exitCode = 1
  }
}

main().catch(async (e) => {
  console.error(`WordPress 联调异常: ${e.message}`)
  // 异常路径同样要清理:上一版只写在正常路径上,脚本崩了就地留下一篇文章没人发现
  try {
    await cleanupCreated()
  } catch (cleanupError) {
    console.error(`清理失败: ${cleanupError.message}`)
  }
  process.exitCode = 1
})
