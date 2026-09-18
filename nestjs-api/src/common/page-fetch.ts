/** 抓取页面 HTML(站内审计 / 竞品分析共用)。失败抛错,由调用方决定如何呈现。 */
export async function fetchPageHtml(url: string, timeoutMs = 15000): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'User-Agent': 'SeoGeo-Agent/1.0' },
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return await res.text()
  } catch (e) {
    const reason = e instanceof Error && e.name === 'AbortError' ? '请求超时' : e instanceof Error ? e.message : String(e)
    throw new Error(`无法抓取页面(${url}): ${reason}`)
  } finally {
    clearTimeout(timer)
  }
}
