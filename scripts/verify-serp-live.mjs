/**
 * SERP 采集链路实测(PRD 5.1 采集层 / PRD 7.1「输入种子词后,系统调用 SERP 数据源并结合
 * 模型生成长尾词」)。
 *
 * 这条链路长期处于"降级运行":本机没起 SearXNG 时 ai-service 会开熔断并退化成纯模型生成,
 * 于是关键字来源全是模型估算(source=model),没人知道真实 SERP 接入后还对不对。
 * 本脚本把 SearXNG → ai-service → NestJS → keywords 表 一路验到底,并给出耗时。
 *
 * 前置:SearXNG 在跑(docker compose up -d searxng,host 8888),
 *       ai-service(8100)、BFF(3000) 在跑。
 *
 * 用法: node scripts/verify-serp-live.mjs
 */
const base = process.env.API_BASE || 'http://127.0.0.1:3000'
const aiBase = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8100').replace(/\/+$/, '')
const searxng = (process.env.SEARXNG_BASE_URL || 'http://localhost:8888').replace(/\/+$/, '')
const token = process.env.INTERNAL_API_TOKEN || 'dev-internal-token'
const email = process.env.SEOGEO_EMAIL || 'admin@user.com'
const password = process.env.SEOGEO_PASSWORD || '12345678'
const PROJECT_ID = Number(process.env.SEOGEO_PROJECT_ID || 1)
// 用真实查询词,不带时间戳:SERP 依据判定比的是「关键词里有没有出现 SERP 语料中的词」,
// 拿一串乱码种子去问,任何结果都会(也应该)被判成纯模型估算
const SEED = process.env.SERP_SEED || 'seo audit checklist'

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}

let cookie = ''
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

/**
 * 登录带重试:服务刚重启时第一次连过去可能刚好撞上监听窗口,
 * 或复用了已被换掉的连接(fetch failed)。校验脚本该对这类竞态有耐心,
 * 否则 CI 会偶发红,而那种红没人会去查。
 */
async function loginWithRetry(attempts = 4) {
  let lastError = null
  for (let i = 1; i <= attempts; i++) {
    try {
      const res = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password }),
        signal: AbortSignal.timeout(15000),
      })
      if (res.status === 200) return res
      lastError = new Error(`HTTP ${res.status}`)
    } catch (e) {
      lastError = e
    }
    if (i < attempts) await new Promise((r) => setTimeout(r, 1000 * i))
  }
  throw new Error(`登录失败(${attempts} 次尝试): ${lastError instanceof Error ? lastError.message : String(lastError)}`)
}

async function main() {
  // ---------- 1. SearXNG 直连 ----------
  let searxOk = false
  let searxCount = 0
  try {
    const res = await fetch(`${searxng}/search?q=${encodeURIComponent('seo tools')}&format=json`, {
      signal: AbortSignal.timeout(20000),
    })
    const json = await res.json()
    searxCount = Array.isArray(json?.results) ? json.results.length : 0
    searxOk = res.status === 200 && searxCount > 0
  } catch (e) {
    searxOk = false
    check('SearXNG 直连(JSON 输出)', false, e instanceof Error ? e.message : String(e))
  }
  if (!results.length) {
    check('SearXNG 直连(JSON 输出)', searxOk, `${searxCount} 条结果 · ${searxng}`)
  }

  // ---------- 2. ai-service 健康与熔断状态 ----------
  let health = null
  try {
    health = await (await fetch(`${aiBase}/healthz`, { signal: AbortSignal.timeout(10000) })).json()
  } catch {
    health = null
  }
  const breaker = health?.dependencies?.serp_breaker ?? null
  check(
    'ai-service 的 SERP 熔断器处于关闭状态(说明最近调用没失败)',
    !!breaker && breaker.open === false,
    breaker ? `open=${breaker.open} failures=${breaker.failures} skipped=${breaker.skipped_calls}` : '拿不到健康状态',
  )

  // ---------- 3. ai-service 的 /serp/search ----------
  let serp = null
  try {
    const res = await fetch(`${aiBase}/serp/search`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Internal-Token': token },
      body: JSON.stringify({ query: SEED, limit: 10 }),
      signal: AbortSignal.timeout(30000),
    })
    serp = unwrap(await res.json())
  } catch (e) {
    serp = null
    check('ai-service /serp/search 返回真实结果', false, e instanceof Error ? e.message : String(e))
  }
  if (serp) {
    check(
      'ai-service /serp/search 返回真实结果(不再是 unavailable 降级态)',
      serp.serp_status === 'ok' && (serp.count ?? 0) > 0,
      `serp_status=${serp.serp_status} count=${serp.count} message=${serp.serp_message ?? '—'}`,
    )
    check(
      '内部令牌校验生效(无令牌直接 401)',
      await (async () => {
        const r = await fetch(`${aiBase}/serp/search`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ query: 'x', limit: 1 }),
        })
        return r.status === 401
      })(),
      '未带 X-Internal-Token 的请求被拒绝',
    )
  }

  // ---------- 4. NestJS 侧的 SERP 接口 ----------
  const raw = await loginWithRetry()
  if (raw.status !== 200) throw new Error(`登录失败 ${raw.status}`)
  cookie = (raw.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')

  const apiSerp = unwrap((await call('/api/serp/search', { method: 'POST', body: JSON.stringify({ query: SEED, limit: 10 }) })).json)
  check(
    'BFF /api/serp/search 透出真实结果(前端 SERP 研究页可直接渲染)',
    (apiSerp?.results?.length ?? 0) > 0,
    `${apiSerp?.results?.length ?? 0} 条 · serp_status=${apiSerp?.serpStatus ?? apiSerp?.serp_status ?? '—'}`,
  )

  // ---------- 5. 关键词扩展是否真的用上了 SERP ----------
  const before = unwrap((await call(`/api/keywords?project_id=${PROJECT_ID}`)).json) ?? []
  const maxIdBefore = before.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0)

  const started = Date.now()
  await call('/api/keywords/expand', {
    method: 'POST',
    body: JSON.stringify({ seed: SEED, count: 6, project_id: PROJECT_ID }),
  })
  const ms = Date.now() - started

  const after = unwrap((await call(`/api/keywords?project_id=${PROJECT_ID}`)).json) ?? []
  const fresh = after.filter((r) => Number(r.id) > maxIdBefore)
  const serpBacked = fresh.filter((r) => r.source === 'serp')
  check(
    '关键词扩展在 SERP 可用时给出 serp 依据的来源标记',
    fresh.length > 0 && serpBacked.length > 0,
    `本次扩展 ${fresh.length} 个词,其中 source=serp 的 ${serpBacked.length} 个(其余为纯模型估算)`,
  )
  check(
    '降级(无 SERP)与有 SERP 的来源标记确实不同源',
    fresh.every((r) => r.source === 'serp' || r.source === 'model'),
    `来源分布:${['serp', 'model'].map((s) => `${s}=${fresh.filter((r) => r.source === s).length}`).join(' ')}`,
  )

  // 依据必须是可解释的:命中了哪些 SERP 语料词,要能从 ai-service 直接读出来
  let evidence = []
  try {
    const res = await fetch(`${aiBase}/keywords/expand`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Internal-Token': token },
      body: JSON.stringify({ seed: SEED, count: 6 }),
      signal: AbortSignal.timeout(60000),
    })
    const data = unwrap(await res.json())
    evidence = (data?.keywords ?? []).map((k) => ({
      keyword: k.keyword,
      source: k.source,
      terms: k.grounded_terms ?? [],
    }))
  } catch {
    evidence = []
  }
  const grounded = evidence.filter((e) => e.source === 'serp')
  check(
    'SERP 依据可解释(每个词带上命中的证据词,而不是一个黑盒标记)',
    evidence.length > 0 && grounded.length > 0 && grounded.every((e) => e.terms.length > 0),
    grounded.length > 0
      ? `${grounded.length}/${evidence.length} 个词有依据,例:${grounded[0].keyword} → [${grounded[0].terms.join(',')}]`
      : 'ai-service 未返回 grounded_terms',
  )
  check(
    '关键词扩展耗时仍在 PRD 2.2 目标内(<15s)',
    ms < 15000,
    `${ms}ms(含一次真实 SERP 查询 + 模型扩展)`,
  )

  // ---------- 6. 任务记录里能看到 SERP 状态 ----------
  const tasks = unwrap((await call(`/api/tasks?limit=20&project_id=${PROJECT_ID}`)).json) ?? []
  const expandTask = tasks.find((t) => t.taskType === 'keyword_expand')
  const out = expandTask?.outputJson ?? {}
  check(
    '任务记录保留了 SERP 状态与来源计数(可观测性)',
    out.serp_status === 'ok' && Number(out.serp_keyword_count ?? 0) > 0,
    `serp_status=${out.serp_status} serp_keyword_count=${out.serp_keyword_count} keyword_count=${out.keyword_count}`,
  )

  // ---------- 7. 依据要落库并回传给前端(否则界面只能显示一个说不清来源的标签) ----------
  const persisted = fresh.filter((r) => r.source === 'serp' && Array.isArray(r.groundedTerms) && r.groundedTerms.length > 0)
  check(
    'SERP 依据词已落库并经 /api/keywords 回传(前端可展示"凭什么")',
    persisted.length > 0,
    persisted.length > 0
      ? `${persisted.length}/${fresh.filter((r) => r.source === 'serp').length} 个 serp 词带证据,例:${persisted[0].keyword} → [${(persisted[0].groundedTerms ?? []).join(',')}]`
      : '接口未回传 groundedTerms(检查实体/服务映射与数据库列)',
  )

  // ---------- 8. 报表给出 SERP 依据占比(采集层通没通一眼可见) ----------
  const overview = unwrap((await call(`/api/reports/overview?project_id=${PROJECT_ID}`)).json)
  check(
    '报表汇总 SERP 依据占比(采集层是否生效的直接信号)',
    (overview?.keywords?.serpGrounded ?? 0) > 0 && (overview?.keywords?.serpGroundedRatio ?? 0) > 0,
    `serpGrounded=${overview?.keywords?.serpGrounded}/${overview?.keywords?.total}(${overview?.keywords?.serpGroundedRatio}%)`,
  )

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log(`失败项: ${failed.map((f) => f.name).join(' ; ')}`)
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error(`SERP 实测异常: ${e.message}`)
  process.exitCode = 1
})
