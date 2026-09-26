/**
 * 残余长任务异步化的端到端校验(geo_enhance / article_compare)。
 *
 * 校验链路:登录 -> 入队(立即返回 taskId) -> 订阅 SSE 阶段进度 -> 终态
 * 从 ai_tasks.output_json 取回完整产物并逐字段断言。
 *
 * 为什么必须查 output_json:异步路径的 HTTP 响应只有一个 taskId,worker 在
 * 另一个进程里跑;若产物没落库,前端拿到终态也无法渲染预览/采用。
 *
 * 用法:
 *   node scripts/verify-async-longtasks.mjs
 *   API_BASE=http://127.0.0.1:3000 SEOGEO_EMAIL=admin@user.com SEOGEO_PASSWORD=12345678 node scripts/verify-async-longtasks.mjs
 */
const base = process.env.API_BASE || 'http://127.0.0.1:3000'
const email = process.env.SEOGEO_EMAIL || 'admin@user.com'
const password = process.env.SEOGEO_PASSWORD || '12345678'

let cookie = ''
const results = []

function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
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

/** 真实读 SSE 流,收集 progress 帧(而不是轮询 DB —— 要验的就是推送本身) */
async function streamTask(taskId, timeoutMs) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  const events = []
  let sseStatus = 0
  try {
    const res = await fetch(`${base}/api/tasks/${taskId}/stream`, {
      headers: { cookie, accept: 'text/event-stream' },
      signal: ctl.signal,
    })
    sseStatus = res.status
    const reader = res.body.getReader()
    const dec = new TextDecoder()
    let buf = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      buf += dec.decode(value, { stream: true })
      let idx
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, idx)
        buf = buf.slice(idx + 2)
        let type = 'message'
        let data = ''
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) type = line.slice(6).trim()
          else if (line.startsWith('data:')) data += line.slice(5).trim()
        }
        if (type !== 'progress' || !data) continue
        try {
          events.push(JSON.parse(data))
        } catch {
          /* 心跳/空帧 */
        }
      }
      const last = events[events.length - 1]
      if (last && ['completed', 'failed', 'pending_review', 'canceled'].includes(last.status)) break
    }
  } catch (e) {
    if (e.name !== 'AbortError') throw e
  } finally {
    clearTimeout(timer)
    ctl.abort()
  }
  return { events, sseStatus }
}

/** 全局 ResponseInterceptor 会把结果包成 {status,trace_id,duration_ms,data,error} */
function unwrap(payload) {
  return payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
}

async function enqueue(taskType, payload, projectId) {
  const res = await call('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({ task_type: taskType, payload, project_id: projectId }),
  })
  const data = unwrap(res.json)
  if (res.status >= 300 || !data?.taskId) {
    throw new Error(`入队失败 ${res.status}: ${res.text.slice(0, 200)}`)
  }
  return data
}

async function getTask(id) {
  const res = await call(`/api/tasks/${id}`)
  return unwrap(res.json)
}

function isTerminal(status) {
  return ['completed', 'failed', 'pending_review', 'canceled'].includes(status)
}

async function main() {
  const raw = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (raw.status !== 200) throw new Error(`登录失败 ${raw.status}: ${(await raw.text()).slice(0, 200)}`)
  // 会话是 httpOnly Cookie:后续所有请求(含 SSE)都靠它,不再有 ?token= 后门
  cookie = (raw.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
  if (!cookie) throw new Error('登录响应没有下发会话 Cookie')
  console.log(`已登录 ${email},会话已建立\n`)

  // 先确认有人在消费队列:没有 worker 时任务会一直停在 queued,SSE 会等满超时才失败,
  // 在 CI 里就是白等十几分钟才报错。这里提前判掉,报错信息直接指向该起什么。
  const preStats = unwrap((await call('/api/tasks/stats')).json)
  const online = preStats?.queue?.workers ?? []
  if (online.length === 0) {
    console.error('没有在线 worker:异步任务不会被消费。请先启动 worker(node dist/worker.js),或直接跑 node scripts/ci-local.mjs')
    process.exitCode = 1
    return
  }
  console.log(`在线 worker:${online.join(', ')}\n`)

  // ---------- 1. geo_enhance 异步 ----------
  const articles = (await call('/api/articles?project_id=1')).json
  const list = articles?.data ?? articles ?? []
  const first = list[0]
  if (!first) throw new Error('文章库为空,请先同步生成一篇正文')
  const one = (await call(`/api/articles/${first.id}`)).json
  const article = one?.data ?? one
  const sourceHtml = article.contentHtml ?? article.content_html ?? ''
  // Article.keyword 是关联实体(Keyword 行),不是字符串
  const sourceKeyword = article.keyword?.keyword ?? undefined
  console.log(`用文章 #${article.id}(${sourceHtml.length} 字符)做 GEO 增强异步校验`)

  const t0 = Date.now()
  const geoQueued = await enqueue(
    'geo_enhance',
    { html: sourceHtml, keyword: sourceKeyword, project_id: 1 },
    1,
  )
  const enqueueMs = Date.now() - t0
  check('geo_enhance 入队立即返回 taskId', !!geoQueued.taskId, `taskId=${geoQueued.taskId} 用时 ${enqueueMs}ms`)

  const geoStream = await streamTask(geoQueued.taskId, 420000)
  const geoEvents = geoStream.events
  const geoStages = [...new Set(geoEvents.map((e) => e.stage))]
  check('geo_enhance SSE 收到阶段进度帧', geoEvents.length >= 2, `${geoEvents.length} 帧,阶段: ${geoStages.join(' → ')}`)
  check(
    'geo_enhance 进度单调不减且覆盖 0→100',
    geoEvents.length > 0 &&
      geoEvents.every((e, i) => i === 0 || e.progress >= geoEvents[i - 1].progress) &&
      geoEvents[geoEvents.length - 1].progress === 100,
    geoEvents.map((e) => `${e.progress}%`).join(','),
  )
  const geoRow = await getTask(geoQueued.taskId)
  check('geo_enhance 终态落库 completed', geoRow.status === 'completed', `status=${geoRow.status} ${geoRow.errorMessage ?? ''}`)
  const geoOut = geoRow.outputJson ?? {}
  check('geo_enhance output_json 含完整 html 产物', typeof geoOut.html === 'string' && geoOut.html.length > 0, `${(geoOut.html ?? '').length} 字符`)
  check(
    'geo_enhance output_json 含增强后审计(前端「保存为草稿」需要)',
    !!geoOut.audit_after && typeof geoOut.audit_after?.score === 'number',
    `audit_after.score=${geoOut.audit_after?.score} geo_after=${geoOut.geo_after?.score}`,
  )
  check(
    'geo_enhance 汇总字段与产物一致',
    geoOut.html_chars === (geoOut.html ?? '').length && geoOut.geo_before_score !== undefined,
    `html_chars=${geoOut.html_chars} geo_before=${geoOut.geo_before_score} geo_after=${geoOut.geo_after_score}`,
  )
  check('geo_enhance 记录模型与耗时', !!geoOut.model && Number(geoOut.latency_ms) > 0, `${geoOut.provider}/${geoOut.model} ${geoOut.latency_ms}ms`)
  console.log('')

  // ---------- 2. article_compare 异步 ----------
  const modelsRes = (await call('/api/model-configs?capability=chat')).json
  const models = (modelsRes?.data ?? modelsRes ?? []).filter((m) => m.isActive)
  check('至少两个已启用聊天模型可供对比', models.length >= 2, models.map((m) => `${m.provider}/${m.modelName}`).join(' vs '))

  const outline = {
    title: '什么是生成式引擎优化（GEO）',
    meta_description: 'GEO 的定义、与 SEO 的区别,以及可落地的做法。',
    sections: [
      { type: 'h2', text: 'GEO 与 SEO 的区别', suggestions: '' },
      { type: 'h2', text: '落地要点', suggestions: '' },
    ],
  }
  const cmpQueued = await enqueue(
    'article_compare',
    {
      keyword: '什么是生成式引擎优化',
      outline,
      with_rag: false,
      models: models.slice(0, 2).map((m) => ({ provider: m.provider, model: m.modelName })),
    },
    1,
  )
  check('article_compare 入队立即返回 taskId', !!cmpQueued.taskId, `taskId=${cmpQueued.taskId}`)

  const cmpStream = await streamTask(cmpQueued.taskId, 600000)
  const cmpEvents = cmpStream.events
  const cmpStages = [...new Set(cmpEvents.map((e) => e.stage))]
  const modelFrames = cmpEvents.filter((e) => (e.message ?? '').includes('模型 '))
  check('article_compare SSE 收到逐模型进度', modelFrames.length >= 2, `${cmpEvents.length} 帧,阶段: ${cmpStages.join(' → ')}`)
  check(
    'article_compare 每帧带「模型 i/N」说明',
    modelFrames.length > 0,
    modelFrames.map((e) => `${e.progress}% ${e.message}`).join(' | '),
  )
  const cmpRow = await getTask(cmpQueued.taskId)
  check('article_compare 终态落库 completed', cmpRow.status === 'completed', `status=${cmpRow.status} ${cmpRow.errorMessage ?? ''}`)
  const cmpOut = cmpRow.outputJson ?? {}
  const cands = Array.isArray(cmpOut.results) ? cmpOut.results : []
  check('article_compare output_json 含 2 个候选', cands.length === 2, `实际 ${cands.length}`)
  const withHtml = cands.filter((c) => typeof c.html === 'string' && c.html.length > 0)
  check('候选带完整 html(前端预览/采用依赖它)', withHtml.length >= 1, cands.map((c) => `${c.model}:${(c.html ?? '').length}字符`).join(' , '))
  check(
    '候选带 SEO/GEO 自检明细',
    cands.every((c) => c.seo && typeof c.seo.score === 'number' && c.seo.geo),
    cands.map((c) => `${c.model} seo=${c.seo?.score} geo=${c.seo?.geo?.score}`).join(' , '),
  )
  check(
    'best_index 指向成功候选',
    Number.isInteger(cmpOut.best_index) && cmpOut.best_index >= 0 && !cands[cmpOut.best_index]?.error,
    `best_index=${cmpOut.best_index}(${cands[cmpOut.best_index]?.model ?? '—'})`,
  )
  check('output_json 带 project_id(异步回填没有 HTTP 上下文)', Number(cmpOut.project_id) === 1, `project_id=${cmpOut.project_id}`)
  console.log('')

  // ---------- 3. 失败重试语义 ----------
  const bad = await enqueue('rag_index', { source_name: 'noop' }, 1)
  // rag_index 少了 urls/text,dispatch 会立刻抛错(不触发模型调用),正好用来验重试次数
  for (let i = 0; i < 40; i++) {
    const row = await getTask(bad.taskId)
    if (isTerminal(row.status)) {
      check('普通类型失败后按 WORKER_MAX_ATTEMPTS 重试', row.attempts === 2, `attempts=${row.attempts} status=${row.status}`)
      check('失败原因落库可读', !!row.errorMessage, String(row.errorMessage).slice(0, 80))
      break
    }
    await new Promise((r) => setTimeout(r, 500))
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log(`失败项: ${failed.map((f) => f.name).join(' ; ')}`)
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error(`校验脚本异常: ${e.message}`)
  process.exitCode = 1
})
