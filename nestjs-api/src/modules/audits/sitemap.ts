/**
 * Sitemap 发现(站内审计的 URL 来源)。
 *
 * 为什么需要:站内审计一次只能审一个 URL,而一个站点动辄几百个页面 ——
 * 靠人工一条条贴 URL 是不现实的,于是"站点整体健康度"这件事在工具里做不成。
 * 站点自己已经给出了页面清单,只是散在两个地方:
 *   1) robots.txt 里的 `Sitemap:` 声明(最权威,站点自己写的);
 *   2) `/sitemap.xml` 这个约定位置(没声明时的兜底)。
 *
 * 三条硬约束:
 * - **全部走 crawlFetch**:出站白名单(SSRF)、robots 校验、按源限速、明确 UA 一个不少。
 *   sitemap 是我们主动去拉别人的文件,没有任何理由绕过合规层。
 * - **有上限**:Sitemap index 可以套很多层,不设上限时一个站点就能让我们读几百个
 *   文件(那本身就是一种攻击面,也会把对方站点打疼)。sitemap 个数、层数、URL 条数
 *   都有硬上限,并在结果里如实回报是否被截断。
 * - **只解析不猜**:XML 用正则抽 `<loc>` 而不是引 XML 库 —— 这样做的前提是把边界
 *   说清楚(`<loc>` 里可能有 CDATA、命名空间、注释),代价是无法处理畸形 XML;
 *   换来的是不为一个只会读两种文档的用途引入依赖与 XXE 风险。
 */
import { Logger } from '@nestjs/common'
import { crawlFetch, declaredSitemaps } from '../../common/crawl-policy'

const logger = new Logger('SitemapDiscovery')

export interface SitemapDiscoveryResult {
  /** 请求探测的站点原点,例如 https://example.com */
  origin: string
  /** robots.txt 里声明的 sitemap(为空表示没声明) */
  declared: string[]
  /** 实际读取过的 sitemap 文件(含 index 展开出来的子 sitemap) */
  fetched: Array<{ url: string; urls: number; kind: 'urlset' | 'index' | 'unknown'; error?: string }>
  /** 去重后的页面 URL */
  urls: string[]
  /** 因上限被截断(还有没读完的 sitemap 或 URL) */
  truncated: boolean
  /** 结果是否来自 robots 声明(false = 退到 /sitemap.xml 约定位置) */
  fromRobots: boolean
}

export interface DiscoverOptions {
  /** 最多返回多少条 URL(硬上限 5000) */
  limit?: number
  /** 最多读几个 sitemap 文件(硬上限 20) */
  maxSitemaps?: number
}

const HARD_MAX_URLS = 5000
const HARD_MAX_SITEMAPS = 20

/** 抽 `<loc>` 内容:容忍 CDATA、命名空间前缀与前后空白 */
export function extractLocs(xml: string): string[] {
  const out: string[] = []
  const re = /<(?:\w+:)?loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/(?:\w+:)?loc>/gi
  let match: RegExpExecArray | null
  while ((match = re.exec(xml)) !== null) {
    const value = match[1].trim()
    if (value) out.push(value)
  }
  return out
}

/** 判断这份 XML 是 sitemap 索引还是普通 urlset */
export function sitemapKind(xml: string): 'urlset' | 'index' | 'unknown' {
  if (/<(?:\w+:)?sitemapindex[\s>]/i.test(xml)) return 'index'
  if (/<(?:\w+:)?urlset[\s>]/i.test(xml)) return 'urlset'
  return 'unknown'
}

function normUrl(url: string): string | null {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    // 去掉 fragment:同一个页面的 #anchor 不是不同的页面
    u.hash = ''
    return u.toString()
  } catch {
    return null
  }
}

export async function discoverSiteUrls(baseUrl: string, options: DiscoverOptions = {}): Promise<SitemapDiscoveryResult> {
  const limit = Math.min(Math.max(1, options.limit ?? 500), HARD_MAX_URLS)
  const maxSitemaps = Math.min(Math.max(1, options.maxSitemaps ?? 10), HARD_MAX_SITEMAPS)

  let origin: string
  try {
    const u = new URL(baseUrl)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol')
    origin = u.origin
  } catch {
    throw new Error(`站点地址无效:${baseUrl}(需要 http/https 的完整地址)`)
  }

  // 先看 robots.txt 有没有声明(declaredSitemaps 内部走的是同一套 robots 缓存)
  let declared: string[] = []
  try {
    declared = await declaredSitemaps(origin)
  } catch (e) {
    logger.warn(`读取 ${origin}/robots.txt 的 Sitemap 声明失败:${e instanceof Error ? e.message : String(e)}`)
  }
  const fromRobots = declared.length > 0
  // 没声明就退到约定位置 —— 这是"站点通常也会有"的合理猜测,不是凭空构造地址
  const seeds = fromRobots ? declared : [`${origin}/sitemap.xml`]

  const fetched: SitemapDiscoveryResult['fetched'] = []
  const urls = new Set<string>()
  const visited = new Set<string>()
  const queue = [...seeds]
  let truncated = false

  while (queue.length > 0) {
    if (fetched.length >= maxSitemaps) {
      truncated = true
      break
    }
    const url = queue.shift() as string
    if (visited.has(url)) continue
    visited.add(url)

    let xml: string
    try {
      // 走合规抓取:白名单 + robots + 限速 + UA(与抓页面同一套规矩)
      const res = await crawlFetch(url, { headers: { Accept: 'application/xml,text/xml,*/*' } }, 20000)
      if (!res.ok) {
        fetched.push({ url, urls: 0, kind: 'unknown', error: `HTTP ${res.status}` })
        continue
      }
      xml = await res.text()
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      fetched.push({ url, urls: 0, kind: 'unknown', error: message })
      logger.warn(`sitemap 读取失败:${url} - ${message}`)
      continue
    }

    const kind = sitemapKind(xml)
    const locs = extractLocs(xml)
    fetched.push({ url, urls: locs.length, kind })

    if (kind === 'index') {
      // 索引里列的是子 sitemap:入队继续读(受 maxSitemaps 限制,不会无限展开)
      for (const loc of locs) {
        if (!visited.has(loc)) queue.push(loc)
      }
      continue
    }
    for (const loc of locs) {
      const normalized = normUrl(loc)
      if (!normalized) continue
      urls.add(normalized)
      if (urls.size >= limit) {
        truncated = true
        break
      }
    }
    if (truncated) break
  }

  if (queue.length > 0) truncated = true

  return {
    origin,
    declared,
    fetched,
    urls: [...urls],
    truncated,
    fromRobots,
  }
}
