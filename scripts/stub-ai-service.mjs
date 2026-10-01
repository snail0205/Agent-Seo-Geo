/**
 * AI 服务的桩(stub),让整套端到端校验在没有 GPU / 没有 Ollama 的环境里也能跑
 * —— CI 与本地 `npm run ci` 都用它顶替 ai-service。
 *
 * 设计取舍:
 * - 只实现 NestJS 侧真正会调到的端点,响应**形状**严格对齐 ai-service(字段名、
 *   嵌套结构都按真实实现抄),内容则是最小的确定性样例:CI 里的断言要可复现,
 *   真实模型的输出恰恰不可复现。
 * - 服务级鉴权照样校验 X-Internal-Token:CI 顺带验证"内部接口不是裸奔的"。
 * - /rag/index 会**真的去抓**给定 URL:并发实测依赖"每个 URL 被抓几次"作为
 *   重复消费的独立证据,桩里假装成功就把这层证据弄没了。
 * - 提供 /__stub/config 注入失败(PRD 8.3 失败重试需要确定性的失败)、注入审计分
 *   (人工审核门需要一篇 < 80 分的文章)与 /__stub/stats 调用计数(断言"没有重复调用模型")。
 *
 * 用法:
 *   node scripts/stub-ai-service.mjs            # 默认 8100 端口
 *   STUB_PORT=8200 node scripts/stub-ai-service.mjs
 */
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'

const PORT = Number(process.env.STUB_PORT || process.env.AI_SERVICE_PORT || 8100)
const TOKEN = process.env.INTERNAL_API_TOKEN || 'dev-internal-token'
/** 检索命中数:默认 0(正好覆盖 PRD 8.1「检索为空」的低可信度场景) */
const RAG_HITS = Number(process.env.STUB_RAG_HITS || 0)
/** 模拟推理耗时(毫秒):并发实测需要一段"任务在途"的窗口 */
let LATENCY_MS = Number(process.env.STUB_LATENCY_MS || 0)
/**
 * /audit/page 返回的 SEO 分。默认 85(>= 80 → 生成后自动完成)。
 * 校验"人工审核门"时需要一篇文章正好落在 < 80 的区间(会转 pending_review),
 * 所以留一个可注入的旋钮,而不是让脚本去改库伪造状态。
 */
let AUDIT_SCORE = Number(process.env.STUB_AUDIT_SCORE || 85)

/** projectId -> Map<sourceUrl, chunks> */
const ragStore = new Map()
const calls = new Map()
const failures = new Map()

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function envelope(data, started) {
  return {
    status: 'success',
    trace_id: randomUUID().replace(/-/g, '').slice(0, 16),
    // 真实的 ai-service 不可能 0ms 返回;桩也不该报 0,否则「耗时 > 0」这类断言
    // 会因为桩太快而在 CI 里假红,反而掩盖真实回归
    duration_ms: Math.max(1, Date.now() - started),
    data,
    error: null,
  }
}

const GEO_CHECKS_BASE = [
  { label: 'answer_block', ok: true, detail: '存在直接答案块' },
  { label: 'list_structure', ok: true, detail: '存在列表结构' },
  { label: 'table_structure', ok: false, detail: '缺少表格' },
  { label: 'faq_structure', ok: true, detail: '存在 FAQ 小节' },
  { label: 'schema_jsonld', ok: false, detail: '缺少 JSON-LD' },
]
const geoGood = () => ({ score: 80, checks: GEO_CHECKS_BASE })
const geoWeak = () => ({ score: 20, checks: GEO_CHECKS_BASE.map((c) => ({ ...c, ok: false })) })

const ARTICLE_HTML = [
  '<html><head>',
  '<title>RAG 增强写作指南</title>',
  '<meta name="description" content="桩服务生成的样例正文,用于端到端校验。">',
  '</head><body>',
  '<h1>RAG 增强写作指南</h1>',
  '<p>直接答案:RAG 增强写作把检索到的素材注入提示词,让本地小模型也能写出有依据的长文。</p>',
  '<h2>为什么需要检索增强</h2><p>小模型记忆有限,不给素材就容易编造事实。</p>',
  '<ul><li>素材先入库</li><li>生成前检索</li><li>引用来源</li></ul>',
  '<h2>常见问题</h2><p>FAQ:没有素材可以生成吗?可以,但结果会被标记为低可信度。</p>',
  '</body></html>',
].join('\n')

const ENHANCED_HTML = ARTICLE_HTML.replace(
  '<h2>为什么需要检索增强</h2>',
  '<h2>直接答案</h2><p>先用一句话回答用户的问题。</p>\n<h2>为什么需要检索增强</h2>',
)

function outlineFor(keyword) {
  return {
    title: `${keyword}:桩服务大纲`,
    meta_description: `${keyword} 的桩服务大纲,含两节正文与写作建议。`,
    sections: [
      { type: 'h2', text: `${keyword} 的核心概念`, suggestions: '先用一句话给出结论' },
      { type: 'h2', text: '常见问题', suggestions: '用 FAQ 结构覆盖长尾问法' },
    ],
  }
}

async function readBody(req) {
  let body = ''
  for await (const chunk of req) body += chunk
  if (!body) return {}
  try {
    return JSON.parse(body)
  } catch {
    return {}
  }
}

async function indexUrls(projectId, urls) {
  const bucket = ragStore.get(projectId) ?? new Map()
  const failed = []
  let chunks = 0
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10000) })
      const html = await res.text()
      if (!res.ok) {
        failed.push({ url, error: `HTTP ${res.status}` })
        continue
      }
      // 粗略按 <p> 段落切块,够用:这套桩只需要"抓到了并且落了块"
      const pieces = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)]
        .map((m) => m[1].replace(/<[^>]+>/g, ' ').trim())
        .filter((t) => t.length > 0)
      const n = Math.max(1, pieces.length)
      bucket.set(url, n)
      chunks += n
    } catch (e) {
      failed.push({ url, error: e instanceof Error ? e.message : String(e) })
    }
  }
  ragStore.set(projectId, bucket)
  return {
    urls: urls.length,
    indexed_urls: urls.length - failed.length,
    chunks,
    failed,
    model: 'nomic-embed-text:stub',
    provider: 'stub',
  }
}

const server = createServer(async (req, res) => {
  const started = Date.now()
  const path = (req.url || '/').split('?')[0]
  const query = new URLSearchParams((req.url || '').split('?')[1] ?? '')

  const send = (payload, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(payload))
  }

  if (path === '/healthz') {
    send({ status: 'ok', service: 'seogeo-ai-stub', dependencies: { serp_breaker: { state: 'open' } } })
    return
  }

  // 控制面:注入失败 / 调整模拟耗时 / 读取调用计数(仅测试使用)
  if (path === '/__stub/stats') {
    send({ status: 'success', data: { calls: Object.fromEntries(calls), failures: Object.fromEntries(failures) } })
    return
  }
  if (path === '/__stub/config') {
    const body = await readBody(req)
    if (body.fail) for (const [p, n] of Object.entries(body.fail)) failures.set(p, Number(n))
    // 并发实测需要一段"任务在途"的窗口:桩太快的话两个 worker 永远采不到同时繁忙
    if (body.latency_ms != null) LATENCY_MS = Math.max(0, Number(body.latency_ms))
    if (body.audit_score != null) AUDIT_SCORE = Math.max(0, Math.min(100, Number(body.audit_score)))
    if (body.reset) {
      calls.clear()
      failures.clear()
      ragStore.clear()
    }
    send({
      status: 'success',
      data: { failures: Object.fromEntries(failures), latency_ms: LATENCY_MS, audit_score: AUDIT_SCORE },
    })
    return
  }

  if (req.headers['x-internal-token'] !== TOKEN) {
    send(
      {
        status: 'error',
        trace_id: randomUUID(),
        duration_ms: Math.max(1, Date.now() - started),
        data: null,
        error: { code: 'unauthorized', message: '内部令牌无效' },
      },
      401,
    )
    return
  }

  calls.set(path, (calls.get(path) ?? 0) + 1)
  const pending = failures.get(path) ?? 0
  if (pending > 0) {
    failures.set(path, pending - 1)
    send({
      status: 'error',
      trace_id: randomUUID().replace(/-/g, '').slice(0, 16),
      duration_ms: Math.max(1, Date.now() - started),
      data: null,
      error: { code: 'stub_injected', message: `桩服务按配置让 ${path} 失败(剩余注入 ${pending - 1} 次)` },
    })
    return
  }
  if (LATENCY_MS > 0) await sleep(LATENCY_MS)

  const body = req.method === 'POST' ? await readBody(req) : {}

  try {
    switch (path) {
      case '/models/chat':
        send(
          envelope(
            { content: '桩服务回复', provider: body.provider ?? 'stub', model: body.model ?? 'stub-chat', latency_ms: 1 },
            started,
          ),
        )
        return
      case '/models/embed':
        send(
          envelope(
            {
              provider: body.provider ?? 'stub',
              model: body.model ?? 'stub-embed',
              dim: 8,
              latency_ms: 1,
              embeddings: (body.texts ?? []).map(() => Array.from({ length: 8 }, () => 0.01)),
            },
            started,
          ),
        )
        return
      case '/keywords/expand': {
        const seed = String(body.seed ?? 'seed')
        const count = Math.max(1, Math.min(Number(body.count ?? 5), 20))
        const keywords = Array.from({ length: count }, (_, i) => ({
          keyword: `${seed} 长尾词 ${i + 1}`,
          search_volume: 100 + i * 10,
          kd: 20 + i,
          intent: i % 2 === 0 ? 'informational' : 'commercial',
          cluster_id: i % 3,
          cluster_name: `${seed} 簇 ${(i % 3) + 1}`,
          cluster_similarity: 0.9 - i * 0.01,
          priority_score: 80 - i,
          source: 'model',
        }))
        send(
          envelope(
            {
              keywords,
              count: keywords.length,
              model: 'stub-chat',
              provider: 'stub',
              serp_status: 'unavailable',
              serp_result_count: 0,
            },
            started,
          ),
        )
        return
      }
      case '/keywords/analyze': {
        const items = (body.keywords ?? []).map((k) => ({
          keyword: k.keyword,
          intent: k.intent ?? 'informational',
          priority_score: 70,
        }))
        send(
          envelope({ keywords: items, count: items.length, model: 'stub-chat', provider: 'stub', clustering: null }, started),
        )
        return
      }
      case '/serp/search':
        send(
          envelope(
            {
              query: body.query,
              serp_status: 'unavailable',
              serp_message: '桩服务:SearXNG 未接入(降级态)',
              count: 0,
              results: [],
              suggestions: [],
              answers: [],
              terms: [],
            },
            started,
          ),
        )
        return
      case '/rag/index': {
        const data = await indexUrls(Number(body.project_id ?? 0), body.urls ?? [])
        send(envelope(data, started))
        return
      }
      case '/rag/index-text': {
        const projectId = Number(body.project_id ?? 0)
        const bucket = ragStore.get(projectId) ?? new Map()
        bucket.set(`text://${body.source_name}`, 1)
        ragStore.set(projectId, bucket)
        send(envelope({ source_name: body.source_name, chunks: 1, failed: [] }, started))
        return
      }
      case '/rag/delete-source': {
        const bucket = ragStore.get(Number(body.project_id ?? 0))
        const deleted = bucket?.delete(body.source_url) ? 1 : 0
        send(envelope({ source_url: body.source_url, deleted }, started))
        return
      }
      case '/rag/clear': {
        const projectId = Number(body.project_id ?? 0)
        const deleted = ragStore.get(projectId)?.size ?? 0
        ragStore.delete(projectId)
        send(envelope({ deleted }, started))
        return
      }
      case '/rag/search': {
        const results = Array.from({ length: RAG_HITS }, (_, i) => ({
          source_url: `http://stub.local/doc/${i}`,
          chunk: `桩服务返回的素材片段 ${i + 1}`,
          score: 0.9 - i * 0.01,
        }))
        send(envelope({ results, model: 'stub-embed', provider: 'stub', dim: 8 }, started))
        return
      }
      case '/rag/list': {
        const projectId = Number(query.get('project_id') ?? 0)
        const bucket = ragStore.get(projectId) ?? new Map()
        const sources = [...bucket.entries()].map(([source_url, chunk_count]) => ({
          source_url,
          chunk_count,
          first_indexed_at: new Date().toISOString(),
          last_indexed_at: new Date().toISOString(),
        }))
        send(
          envelope(
            { project_id: projectId, total_chunks: sources.reduce((s, x) => s + x.chunk_count, 0), sources },
            started,
          ),
        )
        return
      }
      case '/generate/outline':
        send(
          envelope(
            {
              outline: outlineFor(String(body.keyword ?? '关键词')),
              model: 'stub-chat',
              provider: 'stub',
              latency_ms: 1,
              rag_chunks: Array.isArray(body.context_chunks) ? body.context_chunks.length : 0,
            },
            started,
          ),
        )
        return
      case '/generate/article': {
        if (body.staged) {
          const outline = body.outline ?? {}
          const sections = Array.isArray(outline.sections) ? outline.sections : []
          const fragments = [
            {
              key: 'intro',
              kind: 'intro',
              heading: '引言',
              status: 'ok',
              retries: 0,
              html: '<p>桩服务生成的引言。</p>',
              provider: 'stub',
              model: 'stub-chat',
              latency_ms: 1,
            },
            ...sections.map((s, i) => ({
              key: `s${i + 1}`,
              kind: 'section',
              heading: s.text ?? `小节 ${i + 1}`,
              status: 'ok',
              retries: 0,
              html: `<h2>${s.text ?? `小节 ${i + 1}`}</h2><p>桩服务生成的正文段落。</p>`,
              provider: 'stub',
              model: 'stub-chat',
              latency_ms: 1,
            })),
          ]
          send(
            envelope(
              {
                html: ARTICLE_HTML,
                fragments,
                degraded: [],
                model: 'stub-chat',
                provider: 'stub',
                latency_ms: 1,
                fallback_count: 0,
              },
              started,
            ),
          )
          return
        }
        send(
          envelope(
            { html: ARTICLE_HTML, model: 'stub-chat', provider: body.provider ?? 'stub', latency_ms: 1, fallback_count: 0 },
            started,
          ),
        )
        return
      }
      case '/generate/stage-regen':
        send(
          envelope(
            {
              html: '<h2>桩服务重写的小节</h2><p>这是重新生成的段落。</p>',
              status: 'ok',
              error: null,
              retries: 0,
              model: body.model ?? 'stub-chat',
              provider: body.provider ?? 'stub',
              latency_ms: 1,
            },
            started,
          ),
        )
        return
      case '/audit/page':
        send(
          envelope(
            {
              url: body.url ?? null,
              score: AUDIT_SCORE,
              issues: [],
              suggestions: ['可以补充 JSON-LD 结构化数据'],
              geo: geoGood(),
            },
            started,
          ),
        )
        return
      case '/audit/rewrite':
        send(
          envelope(
            {
              suggestions: [
                {
                  category: 'title',
                  target: 'title',
                  issue: '标题缺少关键词',
                  current: '桩服务标题',
                  recommendation: '在标题里前置核心关键词',
                  reason: '提升相关性',
                },
              ],
              model: 'stub-chat',
              provider: 'stub',
              latency_ms: 1,
              audit_score: 85,
              issue_count: 0,
            },
            started,
          ),
        )
        return
      case '/generate/geo-enhance':
        send(
          envelope(
            {
              html: ENHANCED_HTML,
              changes: [{ type: 'answer_block', action: 'insert', detail: '在正文顶部插入直接答案块' }],
              geo_before: geoWeak(),
              geo_after: geoGood(),
              audit_before: { score: 70, issues: [], suggestions: [], geo: geoWeak() },
              audit_after: { score: 85, issues: [], suggestions: [], geo: geoGood() },
              model: body.model ?? 'stub-chat',
              provider: body.provider ?? 'stub',
              latency_ms: 1,
              fallback_count: 0,
            },
            started,
          ),
        )
        return
      case '/competitor/analyze':
        send(
          envelope(
            {
              url: body.url ?? null,
              title: '桩服务竞品页',
              title_length: 7,
              description: '竞品描述',
              description_length: 5,
              word_count: 300,
              heading_tags: { h1: ['标题'], h2: ['小节一', '小节二'], h3: [], h4: [], h5: [], h6: [] },
              missing_alt: 0,
              lists: { ul: 1, ol: 0, li: 3 },
              has_faq: true,
              audit: { score: 80, issues: [], suggestions: [], geo: geoGood() },
            },
            started,
          ),
        )
        return
      case '/competitor/gap':
        send(envelope({ gaps: [], suggestions: ['桩服务:补充对比表格'], model: 'stub-chat', provider: 'stub' }, started))
        return
      default:
        send(
          {
            status: 'error',
            trace_id: randomUUID(),
            duration_ms: Math.max(1, Date.now() - started),
            data: null,
            error: { code: 'not_found', message: `桩服务未实现 ${path}` },
          },
          404,
        )
    }
  } catch (e) {
    send(
      {
        status: 'error',
        trace_id: randomUUID().replace(/-/g, '').slice(0, 16),
        duration_ms: Math.max(1, Date.now() - started),
        data: null,
        error: { code: 'stub_error', message: e instanceof Error ? e.message : String(e) },
      },
      500,
    )
  }
})

server.listen(PORT, '127.0.0.1', () => {
  console.log(`桩 AI 服务已启动:http://127.0.0.1:${PORT}(RAG 命中 ${RAG_HITS},模拟耗时 ${LATENCY_MS}ms)`)
})
