/**
 * 极简 Ollama 桩:只实现 CI 需要的那部分,用来把「抓取合规校验」拉进流水线。
 *
 * 为什么需要它:
 * verify-crawl-policy.mjs 拉的是**真实 ai-service**(这样 robots 策略、限速、UA 这些
 * 才是真代码在跑,而不是桩的复刻),但 RAG 入库那几条断言要走真实嵌入模型 ——
 * 于是这条 PRD 11 唯一的合规证据就只能"本机装了 Ollama 手工跑",CI 里永远不执行。
 *
 * 这个桩只做一件事:按 Ollama 的 /api/embed 协议返回**确定性**的伪向量。
 * 向量本身不需要有意义 —— 校验关心的是"被 robots 拒绝的 URL 一次都没被请求过"、
 * "同源两次请求的间隔不小于 Crawl-delay"、"UA 里带项目标识",这些都发生在
 * 向量化之前或与之无关。
 *
 * 刻意不实现 /api/chat:抓取合规这条链路上用不到。真需要时再补,
 * 免得桩"看起来什么都能做",掩盖掉真实的模型依赖。
 *
 * 用法:node scripts/stub-ollama.mjs           # 默认 11435
 *       STUB_OLLAMA_PORT=12345 node scripts/stub-ollama.mjs
 *       STUB_OLLAMA_PORT=0 node scripts/stub-ollama.mjs    # 让系统分配(见下)
 *
 * ⚠️ 端口 0 = 让系统分配临时端口,启动日志里会打印**实际**监听地址。
 * 为什么要留这条路:Windows 会给自己保留成段的端口(实测本机 `netsh int ipv4 show
 * excludedportrange protocol=tcp` 把 11407–11506 整段占掉,而默认端口 11435 正在其中),
 * 于是桩会以 `EACCES: permission denied` 直接起不来 —— 而它的用途恰恰是"没有 Ollama
 * 时顶上",起不来就等于校验里有几条断言永远跑不到。调用方(verify-crawl-policy.mjs)
 * 现在就用 0 + 读启动日志的方式拿端口。
 */
import { createServer } from 'node:http'

const PORT = Number(process.env.STUB_OLLAMA_PORT ?? 11435)
/** 与默认嵌入模型 nomic-embed-text 一致,避免 documents.embedding_vec 的 vector(768) 报维度错 */
const DIM = Number(process.env.STUB_OLLAMA_DIM || 768)

/**
 * 同一个文本必须得到同一个向量:入库与检索用不同的向量会让相似度毫无意义,
 * 后续若有断言依赖"能检索到刚入库的分块",随机向量会把它变成随机失败。
 * 这里用一个便宜的确定性散列铺开数值,保证非零且稳定。
 */
function embed(text) {
  const vec = new Array(DIM).fill(0)
  const s = String(text)
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i)
    vec[(code + i) % DIM] += 1
    vec[(code * 7 + i) % DIM] += 0.5
  }
  // 归一化,让余弦相似度落在合理区间(全零向量会让除法出现 0/0)
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1
  return vec.map((v) => v / norm)
}

function readJson(req) {
  return new Promise((resolve) => {
    let body = ''
    req.on('data', (c) => {
      body += c
    })
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {})
      } catch {
        resolve({})
      }
    })
  })
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${PORT}`)

  const json = (status, payload) => {
    res.writeHead(status, { 'content-type': 'application/json' })
    res.end(JSON.stringify(payload))
  }

  if (url.pathname === '/healthz') return json(200, { status: 'ok', stub: 'ollama' })

  // 真 Ollama 有这两个端点,ai-service 或运维脚本可能用它探活
  if (url.pathname === '/api/version') return json(200, { version: '0.0.0-stub' })
  if (url.pathname === '/api/tags') return json(200, { models: [{ name: 'stub-embed', model: 'stub-embed' }] })

  if (url.pathname === '/api/embed' && req.method === 'POST') {
    const body = await readJson(req)
    const input = Array.isArray(body.input) ? body.input : [body.input ?? '']
    return json(200, { embeddings: input.map((t) => embed(t)) })
  }

  // 老版单条接口,保持兼容
  if (url.pathname === '/api/embeddings' && req.method === 'POST') {
    const body = await readJson(req)
    return json(200, { embedding: embed(body.prompt ?? '') })
  }

  return json(404, { error: `桩 Ollama 未实现:${req.method} ${url.pathname}` })
})

server.listen(PORT, '127.0.0.1', () => {
  // 打印**实际**端口而不是配置值:PORT 为 0 时由系统分配,调用方靠这行日志拿地址
  const actual = server.address().port
  console.log(`桩 Ollama 已启动:http://127.0.0.1:${actual}(维度 ${DIM},确定性伪向量)`)
})

// 端口被占或被系统保留(Windows 的 excludedportrange)时必须说清楚,
// 否则调用方只会看到一句 "fetch failed"
server.on('error', (e) => {
  console.error(`桩 Ollama 无法监听端口 ${PORT}:${e.message}`)
  process.exit(1)
})
