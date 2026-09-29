/** 抓取页面 HTML(站内审计 / 竞品分析共用)。失败抛错,由调用方决定如何呈现。
 *
 *  出网统一走 crawl-policy 的 crawlFetch:robots.txt 校验 + 按源限速 + 明确 UA
 *  (PRD 11 合规「抓取需遵守站点规则与公开接口限制」)。被 robots 拒绝时抛的是
 *  CrawlDeniedError,调用方可以据此给出"为什么没抓"的可读原因。 */
import { crawlFetch } from './crawl-policy'

export async function fetchPageHtml(url: string, timeoutMs = 15000): Promise<string> {
  try {
    const res = await crawlFetch(url, {}, timeoutMs)
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.text()
  } catch (e) {
    if (e instanceof Error && e.name === 'CrawlDeniedError') throw e
    const reason = e instanceof Error && e.name === 'AbortError' ? '请求超时' : e instanceof Error ? e.message : String(e)
    throw new Error(`无法抓取页面(${url}): ${reason}`)
  }
}
