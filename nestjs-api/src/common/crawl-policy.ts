/**
 * 抓取合规(PRD 11 合规:「抓取需遵守站点规则与公开接口限制」)。
 *
 * 此前所有抓取(站内审计、竞品分析、外链检查、RAG 入库)都是直接 fetch 目标站点:
 * 不看 robots.txt、不限速、UA 也只是一个光秃秃的字符串。这既是合规缺口,也是
 * 把对方站点打疼的现实风险。
 *
 * 这里收敛成三件事,所有出网点统一走 crawlFetch:
 * 1) **robots.txt**:按 UA 解析 Allow/Disallow/Crawl-delay,按 origin 缓存(默认 1h);
 * 2) **按 origin 限速**:同源两次请求至少间隔 CRAWL_MIN_INTERVAL_MS,robots 声明的
 *    Crawl-delay 更大时以它为准;同源请求串行排队,避免并发打爆对方;
 * 3) **明确的 UA**:带项目名与仓库地址,对方管理员能找得到人。
 *
 * 与 Python 侧(ai-service/app/crawl_policy.py)保持同一套判定规则 —— 抓取发生在
 * 两边(站内/竞品在 NestJS,RAG 入库在 Python),规则漂移就等于没规则。
 */
import { Logger } from '@nestjs/common'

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
  /** robots:命中 robots.txt 规则 / unavailable:robots 取不到 / disabled:功能关闭 */
  source: 'robots' | 'unavailable' | 'disabled'
  crawlDelayMs: number | null
}

interface RobotsRules {
  allow: string[]
  disallow: string[]
  crawlDelayMs: number | null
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
 * - 路径匹配取最长前缀,Allow 与 Disallow 等长时 Allow 胜。
 */
export function parseRobots(text: string, userAgent: string): { allow: string[]; disallow: string[]; crawlDelayMs: number | null } {
  const ua = userAgent.toLowerCase()
  const groups: Array<{ agents: string[]; allow: string[]; disallow: string[]; crawlDelayMs: number | null }> = []
  let current: (typeof groups)[number] | null = null

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split('#')[0].trim()
    if (!line) continue
    const idx = line.indexOf(':')
    if (idx < 0) continue
    const field = line.slice(0, idx).trim().toLowerCase()
    const value = line.slice(idx + 1).trim()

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
  return { allow, disallow, crawlDelayMs }
}

/** 路径是否允许:最长匹配优先,Allow 与 Disallow 等长时 Allow 胜(常见实现约定) */
export function robotsAllowsPath(pathWithQuery: string, rules: { allow: string[]; disallow: string[] }): boolean {
  const path = pathWithQuery || '/'
  const len = (rule: string) => (rule === '' ? 0 : rule.length)
  let bestDisallow = -1
  let bestAllow = -1
  for (const rule of rules.disallow) {
    if (rule === '') continue
    if (path.startsWith(rule)) bestDisallow = Math.max(bestDisallow, len(rule))
  }
  for (const rule of rules.allow) {
    if (rule === '') continue
    if (path.startsWith(rule)) bestAllow = Math.max(bestAllow, len(rule))
  }
  if (bestDisallow < 0) return true
  return bestAllow >= bestDisallow
}

async function loadRobots(origin: string): Promise<RobotsRules | null> {
  const cached = robotsCache.get(origin)
  if (cached && cached.expiresAt > Date.now()) return cached.rules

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
      rules = robotsOnError() === 'deny' ? { allow: [], disallow: ['/'], crawlDelayMs: null, fetchedAt: Date.now() } : null
    }
    // 4xx(含 404)= 没有 robots 规则 → 放行(RFC 9309 的 unavailable 语义)
  } catch (e) {
    logger.warn(`robots.txt 取不到(${origin}):${e instanceof Error ? e.message : String(e)}:按 CRAWL_ROBOTS_ON_ERROR=${robotsOnError()} 处理`)
    rules = robotsOnError() === 'deny' ? { allow: [], disallow: ['/'], crawlDelayMs: null, fetchedAt: Date.now() } : null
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
  if (!robotsEnabled()) return { allowed: true, reason: 'robots 校验已关闭(CRAWL_ROBOTS_ENABLED=false)', source: 'disabled', crawlDelayMs: null }
  const origin = originOf(url)
  if (!origin) return { allowed: true, reason: '非 http(s) 地址,跳过 robots 校验', source: 'disabled', crawlDelayMs: null }

  const rules = await loadRobots(origin)
  if (!rules) {
    return { allowed: true, reason: `未取到 ${origin}/robots.txt(视作无规则)`, source: 'unavailable', crawlDelayMs: null }
  }
  const u = new URL(url)
  const allowed = robotsAllowsPath(`${u.pathname}${u.search}`, rules)
  return {
    allowed,
    reason: allowed
      ? `robots.txt 允许(${origin})`
      : `robots.txt 不允许抓取该路径(${origin}${u.pathname});如有需要请先用其它方式获取内容,或改用明确授权的接口`,
    source: 'robots',
    crawlDelayMs: rules.crawlDelayMs,
  }
}

/** 同源串行 + 最小间隔,避免并发打爆对方站点 */
async function awaitCrawlSlot(origin: string, crawlDelayMs: number | null): Promise<void> {
  const interval = Math.max(minIntervalMs(), crawlDelayMs ?? 0)
  const state = hostState.get(origin) ?? { lastAt: 0, chain: Promise.resolve() }
  const previous = state.chain
  let release: () => void = () => {}
  state.chain = new Promise<void>((resolve) => {
    release = resolve
  })
  hostState.set(origin, state)
  await previous
  const wait = state.lastAt === 0 ? 0 : Math.max(0, interval - (Date.now() - state.lastAt))
  if (wait > 0) await sleep(wait)
  state.lastAt = Date.now()
  release()
}

/**
 * 所有出网抓取的统一入口:robots 校验 → 按源排队限速 → 带 UA 请求。
 * 被 robots 拒绝时抛 CrawlDeniedError(code=crawl_denied),调用方据此给出可读提示。
 */
export async function crawlFetch(url: string, init: RequestInit = {}, timeoutMs = 15000): Promise<Response> {
  const decision = await checkCrawlAllowed(url)
  if (!decision.allowed) throw new CrawlDeniedError(`抓取被站点规则拒绝:${decision.reason}`)

  const origin = originOf(url)
  if (origin) await awaitCrawlSlot(origin, decision.crawlDelayMs)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, {
      redirect: 'follow',
      ...init,
      headers: { 'User-Agent': crawlUserAgent(), Accept: 'text/html,*/*', ...(init.headers ?? {}) },
      signal: controller.signal,
    })
  } finally {
    clearTimeout(timer)
  }
}
