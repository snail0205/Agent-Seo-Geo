/**
 * 抓取合规(PRD 11 合规:「抓取需遵守站点规则与公开接口限制」)。
 *
 * 此前所有抓取(站内审计、竞品分析、外链检查、RAG 入库)都是直接 fetch 目标站点:
 * 不看 robots.txt、不限速、UA 也只是一个光秃秃的字符串。这既是合规缺口,也是
 * 把对方站点打疼的现实风险。
 *
 * 这里收敛成四件事,所有出网点统一走 crawlFetch:
 * 0) **出站地址白名单**(见 ./url-guard.ts):拒绝内网/本机目标,重定向逐跳校验;
 * 1) **robots.txt**:按 UA 解析 Allow/Disallow/Crawl-delay,按 origin 缓存(默认 1h);
 * 2) **按 origin 限速**:同源两次请求至少间隔 CRAWL_MIN_INTERVAL_MS,robots 声明的
 *    Crawl-delay 更大时以它为准;同源请求串行排队,避免并发打爆对方;
 * 3) **明确的 UA**:带项目名与仓库地址,对方管理员能找得到人。
 *
 * 与 Python 侧(ai-service/app/crawl_policy.py)保持同一套判定规则 —— 抓取发生在
 * 两边(站内/竞品在 NestJS,RAG 入库在 Python),规则漂移就等于没规则。
 */
import { Logger } from '@nestjs/common'
import { Redis } from 'ioredis'
import { assertUrlAllowed } from './url-guard'

const logger = new Logger('CrawlPolicy')

export class CrawlDeniedError extends Error {
  readonly code = 'crawl_denied'
  constructor(message: string) {
    super(message)
    this.name = 'CrawlDeniedError'
  }
}

export interface CrawlDecision {
  allowed: boolean
  /** 人类可读的判定依据(进错误信息与任务记录) */
  reason: string
  /** robots:命中 robots.txt 规则 / unavailable:robots 取不到 / disabled:功能关闭 / unsafe:地址本身不被允许 */
  source: 'robots' | 'unavailable' | 'disabled' | 'unsafe'
  /** robots 声明的 Crawl-delay 与 Request-rate 里**更严格**的那个(毫秒) */
  crawlDelayMs: number | null
  /** robots 里声明的 Sitemap 地址(绝对地址;站内审计的 URL 发现用它) */
  sitemaps: string[]
}

interface RobotsRules {
  allow: string[]
  disallow: string[]
  crawlDelayMs: number | null
  requestRateMs: number | null
  sitemaps: string[]
  fetchedAt: number
}

const robotsCache = new Map<string, { rules: RobotsRules | null; expiresAt: number }>()
/** origin -> 上一次请求结束时间 + 排队链(同源串行) */
const hostState = new Map<string, { lastAt: number; chain: Promise<void> }>()

function envInt(name: string, fallback: number): number {
  const raw = Number(process.env[name])
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback
}

const DEFAULT_CRAWL_UA = 'SeoGeo-Agent/1.0 (+https://github.com/snail0205/Agent-Seo-Geo; content research and site audit)'

let uaWarned = false

/**
 * 抓取用的 UA。
 *
 * **必须是 ASCII**:HTTP 头不是 UTF-8 字符串,带上中文会直接抛错 —— 实测
 * Node(undici)报 `Cannot convert argument to a ByteString`,Python(httpx)报
 * `UnicodeEncodeError`,而且是在每次抓取时抛,表现为"所有页面都抓不下来"。
 * 环境变量里配了非 ASCII 就过滤掉并告警一次,别让这种错误以"抓取全挂"的形式出现。
 */
export function crawlUserAgent(): string {
  const raw = (process.env.CRAWL_USER_AGENT || DEFAULT_CRAWL_UA).trim()
  const ascii = raw.replace(/[^\x20-\x7e]/g, '').trim()
  if (ascii !== raw && !uaWarned) {
    uaWarned = true
    logger.warn(`CRAWL_USER_AGENT 含非 ASCII 字符,已过滤为 "${ascii}"(HTTP 头只能是 ASCII)`)
  }
  return ascii || DEFAULT_CRAWL_UA
}

function robotsEnabled(): boolean {
  return process.env.CRAWL_ROBOTS_ENABLED !== 'false'
}

function minIntervalMs(): number {
  return envInt('CRAWL_MIN_INTERVAL_MS', 1000)
}

function robotsTtlMs(): number {
  return envInt('CRAWL_ROBOTS_TTL_MS', 60 * 60 * 1000)
}

/** robots.txt 取不到(5xx/网络异常)时的策略。默认放行 + 告警:这是内容工具,
 *  对方 robots 临时 5xx 就把用户的正常抓取全挡住并不合理;要更严格可设为 deny。 */
function robotsOnError(): 'allow' | 'deny' {
  return process.env.CRAWL_ROBOTS_ON_ERROR === 'deny' ? 'deny' : 'allow'
}

function originOf(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    return `${u.protocol}//${u.host}`
  } catch {
    return null
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

/**
 * 解析 robots.txt。规则按 RFC 9309 的常用子集实现:
 * - 只取与我们 UA 匹配的组(UA token 命中,或 `*`);
 * - 有多个组匹配时取"更具体"的那个(非 `*` 优先);
 * - 路径匹配取最长前缀,Allow 与 Disallow 等长时 Allow 胜;
 * - `Sitemap`(全局指令)与 `Request-rate`(非标准但常见)一并解析出来。
 */
export function parseRobots(
  text: string,
  userAgent: string,
): { allow: string[]; disallow: string[]; crawlDelayMs: number | null; requestRateMs: number | null; sitemaps: string[] } {
  const ua = userAgent.toLowerCase()
  const groups: Array<{ agents: string[]; allow: string[]; disallow: string[]; crawlDelayMs: number | null }> = []
  let current: (typeof groups)[number] | null = null
  /**
   * Sitemap 是**全局**指令(RFC 9309 明确它不属于任何一组):它描述的是站点,
   * 不是"给某个爬虫看的规则"。所以不做组过滤,凡出现就收集 —— Google/Bing 也是
   * 这个口径,只有 Yandex 按组理解。
   */
  const sitemaps: string[] = []

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim()
    if (!line) continue
    const idx = line.indexOf(':')
    if (idx < 0) continue
    const field = line.slice(0, idx).trim().toLowerCase()
    const value = line.slice(idx + 1).trim()

    if (field === 'sitemap') {
      // 只收绝对地址:相对地址没有站点上下文可拼,猜一个只会抓错地方
      if (/^https?:\/\//i.test(value) && !sitemaps.includes(value)) sitemaps.push(value)
      continue
    }

    if (field === 'user-agent') {
      // 连续多个 User-agent 行属于同一组;遇到新的 UA 行且当前组已有规则则另起一组
      if (current && (current.allow.length > 0 || current.disallow.length > 0 || current.crawlDelayMs !== null)) {
        current = null
      }
      if (!current) {
        current = { agents: [], allow: [], disallow: [], crawlDelayMs: null }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      continue
    }
    if (!current) continue
    if (field === 'allow') current.allow.push(value)
    else if (field === 'disallow') current.disallow.push(value)
    else if (field === 'crawl-delay') {
      const secs = Number(value)
      if (Number.isFinite(secs) && secs >= 0) current.crawlDelayMs = Math.round(secs * 1000)
    }
  }

  const matches = (agents: string[]) =>
    agents.some((a) => a === '*' || (a.length > 0 && ua.includes(a)))
  const specific = groups.filter((g) => matches(g.agents) && g.agents.every((a) => a !== '*'))
  const wildcard = groups.filter((g) => matches(g.agents) && g.agents.some((a) => a === '*'))
  const chosen = specific.length > 0 ? specific : wildcard

  const allow: string[] = []
  const disallow: string[] = []
  let crawlDelayMs: number | null = null
  for (const g of chosen) {
    allow.push(...g.allow)
    disallow.push(...g.disallow)
    if (g.crawlDelayMs != null) crawlDelayMs = Math.max(crawlDelayMs ?? 0, g.crawlDelayMs)
  }
  return { allow, disallow, crawlDelayMs, requestRateMs: parseRequestRate(text), sitemaps }
}

/**
 * `Request-rate: <次数>/<秒数>`(Yandex 的非标准扩展)→ 最小间隔毫秒。
 *
 * 语义是"每 N 秒最多 M 次",换算成间隔 = 秒数/次数 × 1000(于是 2/10 与 1/5 等价)。
 * 非法值一律**忽略**而不是当 0:分母写 0 时前者会让限速失效、后者会直接除零 ——
 * 两种都不能发生。与 Crawl-delay 同时存在时取更严格的那个(见 awaitCrawlSlot)。
 */
function parseRequestRate(text: string): number | null {
  let requestRateMs: number | null = null
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim()
    const idx = line.indexOf(':')
    if (idx < 0 || line.slice(0, idx).trim().toLowerCase() !== 'request-rate') continue
    const match = /^(\d+)\s*\/\s*(\d+)$/.exec(line.slice(idx + 1).trim())
    if (!match) continue
    const requests = Number(match[1])
    const seconds = Number(match[2])
    if (requests <= 0 || seconds <= 0) continue
    requestRateMs = Math.max(requestRateMs ?? 0, Math.round((seconds / requests) * 1000))
  }
  return requestRateMs
}

/**
 * robots 路径模式匹配(RFC 9309)。
 *
 * 之前只做前缀匹配,于是 `Disallow: /*.pdf$` 这类规则会被当成字面量前缀 ——
 * 结果是**偏宽松**(该禁的没禁)。这里补两条语义:
 * - `*` 匹配任意字符序列;
 * - 结尾的 `$` 锚定到路径末尾(中间的 `$` 仍是字面量);
 * 没有 `$` 时按前缀匹配。
 */
export function ruleMatchesPath(path: string, rule: string): boolean {
  if (!rule) return false
  const anchored = rule.endsWith('$')
  const pattern = anchored ? rule.slice(0, -1) : rule
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  const regex = new RegExp(`^${escaped}${anchored ? '$' : ''}`)
  return regex.test(path)
}

/** 规则"具体度":模式越长越具体(通配符按字面长度计,与主流实现一致) */
function patternLength(rule: string): number {
  return rule.replace(/\$$/, '').length
}

/** 路径是否允许:最长匹配优先,Allow 与 Disallow 等长时 Allow 胜(常见实现约定) */
export function robotsAllowsPath(pathWithQuery: string, rules: { allow: string[]; disallow: string[] }): boolean {
  const path = pathWithQuery || '/'
  let bestDisallow = -1
  let bestAllow = -1
  for (const rule of rules.disallow) {
    if (ruleMatchesPath(path, rule)) bestDisallow = Math.max(bestDisallow, patternLength(rule))
  }
  for (const rule of rules.allow) {
    if (ruleMatchesPath(path, rule)) bestAllow = Math.max(bestAllow, patternLength(rule))
  }
  if (bestDisallow < 0) return true
  return bestAllow >= bestDisallow
}

async function loadRobots(origin: string): Promise<RobotsRules | null> {
  const cached = robotsCache.get(origin)
  if (cached && cached.expiresAt > Date.now()) return cached.rules

  /** robots 取不到且策略是 deny 时的"全站禁止"规则(其余字段无意义,保持结构一致) */
  const denyAll = (): RobotsRules => ({
    allow: [],
    disallow: ['/'],
    crawlDelayMs: null,
    requestRateMs: null,
    sitemaps: [],
    fetchedAt: Date.now(),
  })

  // robots.txt 也要过出站白名单。这一步不能省:`loadRobots` 用的是裸 fetch,
  // 少了它,`checkCrawlAllowed('http://169.254.169.254/…')` 会**先去连一次内网**
  // 再谈别的 —— 后面的 crawlFetch 虽然会拒,但那次连接已经发出去了
  // (盲 SSRF:能探测内网端口是否开放,也能用耗时侧信道区分目标)。
  // 这里直接返回"没有规则"而不是"全站禁止":拒绝的真正理由是地址本身不被允许,
  // 由 checkCrawlAllowed 明确说出来,不该伪装成"对方的 robots 不让抓"。
  try {
    await assertUrlAllowed(origin)
  } catch (e) {
    logger.warn(`跳过 ${origin}/robots.txt:${e instanceof Error ? e.message : String(e)}`)
    robotsCache.set(origin, { rules: null, expiresAt: Date.now() + 60_000 })
    return null
  }

  const url = `${origin}/robots.txt`
  let rules: RobotsRules | null = null
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': crawlUserAgent(), Accept: 'text/plain,*/*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(10000),
    })
    if (res.status >= 200 && res.status < 300) {
      const parsed = parseRobots(await res.text(), crawlUserAgent())
      rules = { ...parsed, fetchedAt: Date.now() }
    } else if (res.status >= 500) {
      logger.warn(`robots.txt 返回 ${res.status}(${origin}):按 CRAWL_ROBOTS_ON_ERROR=${robotsOnError()} 处理`)
      rules = robotsOnError() === 'deny' ? denyAll() : null
    }
    // 4xx(含 404)= 没有 robots 规则 → 放行(RFC 9309 的 unavailable 语义)
  } catch (e) {
    logger.warn(`robots.txt 取不到(${origin}):${e instanceof Error ? e.message : String(e)}:按 CRAWL_ROBOTS_ON_ERROR=${robotsOnError()} 处理`)
    rules = robotsOnError() === 'deny' ? denyAll() : null
  }

  // 取不到时也缓存(短 TTL),避免每个请求都去撞一次坏掉的 robots.txt
  robotsCache.set(origin, {
    rules,
    expiresAt: Date.now() + (rules ? robotsTtlMs() : Math.min(robotsTtlMs(), 60_000)),
  })
  return rules
}

export function clearCrawlCache(): void {
  robotsCache.clear()
  hostState.clear()
}

/** 只判定不请求:给需要"先解释为什么不做"的调用方用 */
export async function checkCrawlAllowed(url: string): Promise<CrawlDecision> {
  if (!robotsEnabled()) {
    return { allowed: true, reason: 'robots 校验已关闭(CRAWL_ROBOTS_ENABLED=false)', source: 'disabled', crawlDelayMs: null, sitemaps: [] }
  }
  const origin = originOf(url)
  if (!origin) {
    return { allowed: true, reason: '非 http(s) 地址,跳过 robots 校验', source: 'disabled', crawlDelayMs: null, sitemaps: [] }
  }

  // 地址白名单先行:内网/本机目标当场拒绝,连 robots.txt 都不去取(否则就是一次盲 SSRF)
  try {
    await assertUrlAllowed(url)
  } catch (e) {
    return {
      allowed: false,
      reason: e instanceof Error ? e.message : String(e),
      source: 'unsafe',
      crawlDelayMs: null,
      sitemaps: [],
    }
  }

  const rules = await loadRobots(origin)
  if (!rules) {
    return { allowed: true, reason: `未取到 ${origin}/robots.txt(视作无规则)`, source: 'unavailable', crawlDelayMs: null, sitemaps: [] }
  }
  const u = new URL(url)
  const allowed = robotsAllowsPath(`${u.pathname}${u.search}`, rules)
  return {
    allowed,
    reason: allowed
      ? `robots.txt 允许(${origin})`
      : `robots.txt 不允许抓取该路径(${origin}${u.pathname});如有需要请先用其它方式获取内容,或改用明确授权的接口`,
    source: 'robots',
    // Crawl-delay 与 Request-rate 同时存在时取**更严格**的:两个都是站点的限速意愿,
    // 取宽松的那个等于无视其中一条
    crawlDelayMs: stricterInterval(rules.crawlDelayMs, rules.requestRateMs),
    sitemaps: rules.sitemaps,
  }
}

/** 两个可选间隔里取更严格(更大)的一个 */
function stricterInterval(a: number | null, b: number | null): number | null {
  if (a == null) return b
  if (b == null) return a
  return Math.max(a, b)
}

/**
 * 站点在 robots.txt 里声明的 Sitemap 地址(绝对地址)。
 *
 * 站内审计用它做 URL 发现:一个站点几百个页面,靠人工一条条贴 URL 是不现实的,
 * 而 robots 里的 Sitemap 正是站点自己给出的"页面清单"。返回空数组表示没有声明
 * (调用方可以再退到 /sitemap.xml 约定位置)。
 */
export async function declaredSitemaps(url: string): Promise<string[]> {
  const origin = originOf(url)
  if (!origin) return []
  const rules = await loadRobots(origin)
  return rules?.sitemaps ?? []
}

/** 同源串行 + 最小间隔(进程内),避免并发打爆对方站点 */
async function awaitLocalSlot(origin: string, intervalMs: number): Promise<void> {
  const state = hostState.get(origin) ?? { lastAt: 0, chain: Promise.resolve() }
  const previous = state.chain
  let release: () => void = () => {}
  state.chain = new Promise<void>((resolve) => {
    release = resolve
  })
  hostState.set(origin, state)
  await previous
  const wait = state.lastAt === 0 ? 0 : Math.max(0, intervalMs - (Date.now() - state.lastAt))
  if (wait > 0) await sleep(wait)
  state.lastAt = Date.now()
  release()
}

// ---------- 跨进程限速(Redis) ----------

let rateRedis: Redis | null = null
let rateRedisTried = false
let rateRedisWarned = false

/**
 * 跨进程限速用的 Redis 连接。
 *
 * 为什么需要:进程内限速只能管住自己。多 worker / 多 API 实例同时抓同一个站点时,
 * 每个进程都以为自己"间隔够了",合起来照样能把对方打疼(外链批量检查尤其明显)。
 *
 * 用 SET NX PX 抢一个按 origin 命名的槽位:抢到就立刻走,抢不到就等它的 TTL 过期。
 * 这不是队列而是限流器 —— 争用时会有等待,但**绝不会超过设定的速率**。
 * Redis 不可用时安静退化为进程内限速(抓取本身不能被可观测性组件拖垮)。
 */
function rateLimitRedis(): Redis | null {
  if (process.env.CRAWL_DISTRIBUTED_LIMIT === 'false') return null
  if (rateRedisTried) return rateRedis
  rateRedisTried = true
  try {
    const client = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
      maxRetriesPerRequest: 2,
      // 必须开着离线队列:抓取往往发生在进程刚起来的头几个请求里,此时连接可能还没 ready,
      // 关掉队列会让第一条命令直接抛错 → 静默退化成进程内限速(实测就是这样,
      // 两个实例的抓取间隔只有 48ms,等于跨进程限速根本没生效)。
      enableOfflineQueue: true,
      lazyConnect: false,
      retryStrategy: (times) => Math.min(times * 500, 5000),
    })
    client.on('error', (e) => {
      if (!rateRedisWarned) {
        rateRedisWarned = true
        logger.warn(`跨进程限速用 Redis 不可用,退化为进程内限速:${e.message}`)
      }
    })
    rateRedis = client
  } catch (e) {
    rateRedis = null
    logger.warn(`跨进程限速初始化失败,退化为进程内限速:${e instanceof Error ? e.message : String(e)}`)
  }
  return rateRedis
}

/** 抢跨进程槽位;返回 false 表示拿不到 Redis(调用方按进程内限速处理) */
async function awaitDistributedSlot(origin: string, intervalMs: number): Promise<boolean> {
  const client = rateLimitRedis()
  if (!client) return false
  const key = `seogeo:crawl:slot:${origin}`
  // 上限:最多等两个间隔,避免 Redis 抖动时把请求永久挂住
  const deadline = Date.now() + Math.max(intervalMs * 2, 5000)
  for (;;) {
    try {
      const ok = await client.set(key, '1', 'PX', Math.max(1, intervalMs), 'NX')
      if (ok === 'OK') return true
      const ttl = await client.pttl(key)
      // 分片睡眠:一次睡满 TTL 会在槽位提前释放时白等
      const wait = ttl > 0 ? Math.min(ttl, 200) : 50
      if (Date.now() + wait > deadline) {
        logger.warn(`跨进程限速等待超时(${origin}),本次直接放行以免卡住抓取`)
        return true
      }
      await sleep(wait)
    } catch (e) {
      if (!rateRedisWarned) {
        rateRedisWarned = true
        logger.warn(`跨进程限速命令失败,退化为进程内限速:${e instanceof Error ? e.message : String(e)}`)
      }
      return false
    }
  }
}

/** 同源串行 + 最小间隔:先过进程内,再过跨进程(Redis 可用时) */
async function awaitCrawlSlot(origin: string, crawlDelayMs: number | null): Promise<void> {
  const interval = Math.max(minIntervalMs(), crawlDelayMs ?? 0)
  await awaitLocalSlot(origin, interval)
  await awaitDistributedSlot(origin, interval)
}

/** 最多跟随几次重定向(与 Python 侧 crawl_policy.get 的 max_redirects 同口径) */
function maxRedirects(): number {
  return envInt('CRAWL_MAX_REDIRECTS', 5)
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308
}

/**
 * 所有出网抓取的统一入口:地址白名单 → robots 校验 → 按源排队限速 → 带 UA 请求。
 *
 * - 被 robots 拒绝抛 CrawlDeniedError(code=crawl_denied);
 * - 目标是内网/本机抛 UnsafeUrlError(code=unsafe_url);
 * - 两者都由调用方翻译成可读原因。
 *
 * **重定向必须自己逐跳处理**。原先写的是 `redirect: 'follow'`,等于留了一个
 * 现成的 SSRF 绕过口子:先用一个公网域名过白名单,再 302 到 169.254.169.254,
 * 内网地址根本不会被检查一次。Python 侧(crawl_policy.get)一直是逐跳校验的,
 * 这里补齐后才算两侧同一道防线 —— 附带好处是每一跳也会重新过 robots 与限速。
 */
export async function crawlFetch(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase()
  const followAllowed = method === 'GET' || method === 'HEAD'
  const limit = maxRedirects()
  let current = url

  for (let hop = 0; ; hop++) {
    // 1) 出站白名单:字面量 IP 直接判定,DNS 解析后逐地址判定
    const addresses = await assertUrlAllowed(current)
    // 2) robots 校验
    const decision = await checkCrawlAllowed(current)
    if (!decision.allowed) throw new CrawlDeniedError(`抓取被站点规则拒绝:${decision.reason}`)
    // 3) 按源排队限速(进程内 + 跨进程)
    const origin = originOf(current)
    if (origin) await awaitCrawlSlot(origin, decision.crawlDelayMs)

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    let res: Response
    try {
      res = await fetch(current, {
        ...init,
        method,
        // 手动逐跳:见上面的说明,`follow` 会绕过白名单
        redirect: 'manual',
        headers: { 'User-Agent': crawlUserAgent(), Accept: 'text/html,*/*', ...(init.headers ?? {}) },
        signal: controller.signal,
      })
    } finally {
      clearTimeout(timer)
    }

    if (!followAllowed || !isRedirect(res.status)) return res

    const location = res.headers.get('location')
    // 释放中间响应,避免占用连接(不读 body 就丢掉会被 socket 池拖住)
    await res.body?.cancel().catch(() => undefined)
    if (!location) throw new CrawlDeniedError(`重定向缺少 Location 头:${current}`)
    const next = new URL(location, current).toString()

    if (hop >= limit) throw new CrawlDeniedError(`重定向次数超过 ${limit} 次,已放弃:${url}`)
    logger.debug(`抓取重定向(${res.status}):${current} → ${next}(解析到 ${addresses.join(',') || '—'})`)
    current = next
  }
}
