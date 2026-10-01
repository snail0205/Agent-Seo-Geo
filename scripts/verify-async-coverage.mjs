/**
 * A1「长任务异步化收口」校验。
 *
 * 这一项修的是两个具体毛病:
 *   1) 队列白名单只有 9 种类型,审计 / 关键词分析 / 竞品 / 章节重生成即使有 worker
 *      handler 也入不了队(审计任务只能同步阻塞请求);
 *   2) 业务入口只提供同步语义,前端想异步就必须绕到通用 POST /api/tasks 自己拼 payload ——
 *      等于把"哪些字段属于这个业务动作"的知识复制到调用方,迟早漂移。
 *
 * 校验分两层:
 *   - 静态一致性:白名单 ⇄ worker dispatch 必须逐类型对齐。这是最容易漏的地方
 *     (加了类型忘了加 handler = 任务入队成功却在执行时报"未知类型");
 *   - 运行时:业务入口带 async=true 时真的只入队并返回句柄,worker 跑完后
 *     产物能从任务里取回(异步路径拿不到同步响应,产物没落库就等于白跑)。
 *
 * 用法:
 *   node scripts/verify-async-coverage.mjs
 *   API_BASE=http://127.0.0.1:3000 node scripts/verify-async-coverage.mjs
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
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

function unwrap(payload) {
  return payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
}

const TERMINAL = ['completed', 'failed', 'pending_review', 'canceled']

async function getTask(id) {
  const res = await call(`/api/tasks/${id}`)
  const data = unwrap(res.json)
  if (!data?.id && !data?.taskId) throw new Error(`读取任务 ${id} 失败: ${res.text.slice(0, 200)}`)
  return data
}

/** 轮询到终态(不依赖 SSE:这一项验的是"产物能不能取回",不是推送) */
async function waitTerminal(id, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await getTask(id)
    const status = last.status ?? last.task?.status
    if (TERMINAL.includes(status)) return last
    await new Promise((r) => setTimeout(r, 400))
  }
  throw new Error(`任务 ${id} 在 ${timeoutMs}ms 内没有到达终态(最后状态 ${last?.status})`)
}

/**
 * 真实读 SSE 流,收集 progress 帧。
 *
 * 为什么必须单独验:任务落库写终态 ≠ 订阅者收到终态。若业务方法绕过
 * TaskProgressService 直接 tasks.update(),库里状态是对的,而 SSE 会永远停在
 * "执行中" —— 前端只能靠轮询兜底,PRD 4 的"实时进度"就名存实亡。
 * 这个坑正是加异步入口时踩过的,所以这里盯的是"推送",不是"状态"。
 */
async function streamTask(taskId, timeoutMs) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  const events = []
  try {
    const res = await fetch(`${base}/api/tasks/${taskId}/stream`, {
      headers: { cookie, accept: 'text/event-stream' },
      signal: ctl.signal,
    })
    if (!res.ok || !res.body) return { events, status: res.status }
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
      if (last && TERMINAL.includes(last.status)) break
    }
  } catch (e) {
    if (e.name !== 'AbortError') throw e
  } finally {
    clearTimeout(timer)
    ctl.abort()
  }
  return { events, status: 200 }
}

// ---------- 静态:白名单 ⇄ dispatch ----------

function staticParity() {
  const typesSrc = readFileSync(`${ROOT}nestjs-api/src/common/task-types.ts`, 'utf8')
  const arrayBody = typesSrc.split('QUEUE_TASK_TYPES = [')[1]?.split('] as const')[0] ?? ''
  const whitelist = [...arrayBody.matchAll(/'([a-z_]+)'/g)].map((m) => m[1])

  const workerSrc = readFileSync(`${ROOT}nestjs-api/src/worker/worker.service.ts`, 'utf8')
  const dispatchBody = workerSrc.split('private async dispatch(')[1] ?? ''
  const handlers = [...dispatchBody.matchAll(/case '([a-z_]+)':/g)].map((m) => m[1])

  check('白名单非空且被解析出来', whitelist.length >= 10, `${whitelist.length} 种类型`)

  const missing = whitelist.filter((t) => !handlers.includes(t))
  check(
    '白名单里的每种类型都有 worker handler(漏加 handler 会变成"入队成功但执行即失败")',
    missing.length === 0,
    missing.length ? `缺少 handler: ${missing.join(', ')}` : `${handlers.length} 个 handler 全覆盖`,
  )

  const orphan = handlers.filter((t) => !whitelist.includes(t))
  check(
    '没有"有 handler 却入不了队"的类型(这类任务等于永远跑不到)',
    orphan.length === 0,
    orphan.length ? `未列入白名单: ${orphan.join(', ')}` : '无孤儿 handler',
  )

  // 这三类是这次新增的:没有它们,"业务入口异步化"就无从谈起
  const newlyAdded = ['page_audit', 'audit_rewrite', 'keyword_analyze', 'competitor_analyze', 'competitor_gap', 'article_stage_regen', 'article_pick', 'article_outline_regen']
  const stillMissing = newlyAdded.filter((t) => !whitelist.includes(t))
  check(
    '审计/关键词分析/竞品/章节重生成已进入队列白名单',
    stillMissing.length === 0,
    stillMissing.length ? `仍缺失: ${stillMissing.join(', ')}` : newlyAdded.join(', '),
  )

  return whitelist
}

async function main() {
  const raw = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (raw.status !== 200) throw new Error(`登录失败 ${raw.status}: ${(await raw.text()).slice(0, 200)}`)
  cookie = (raw.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
  if (!cookie) throw new Error('登录响应没有下发会话 Cookie')
  console.log(`已登录 ${email}\n`)

  console.log('— 静态一致性:队列白名单 ⇄ worker dispatch —')
  staticParity()

  const stats = unwrap((await call('/api/tasks/stats')).json)
  const workers = stats?.queue?.workers ?? []
  if (workers.length === 0) {
    console.error('\n没有在线 worker:异步任务不会被消费。请先启动 worker(node dist/worker.js),或直接跑 node scripts/ci-local.mjs')
    process.exitCode = 1
    return
  }
  console.log(`\n在线 worker:${workers.join(', ')}\n`)

  const supported = (stats?.supportedTypes ?? []).map((t) => t.type)
  check(
    '/api/tasks/stats 暴露的可异步类型与白名单一致',
    ['page_audit', 'audit_rewrite', 'keyword_analyze'].every((t) => supported.includes(t)),
    `${supported.length} 种可选类型`,
  )

  // ---------- 运行时 1:同步语义未被破坏(向后兼容) ----------
  console.log('\n— 运行时:业务入口 async 通道 —')
  const syncAudit = await call('/api/audits', {
    method: 'POST',
    body: JSON.stringify({ html: '<html><head><title>同步审计</title></head><body><h1>同步审计</h1><p>正文内容足够长以便通过长度检查。'.repeat(20) + '</p></body></html>', keyword: '同步审计', project_id: 1 }),
  })
  const syncData = unwrap(syncAudit.json)
  check(
    '不传 async 时仍是同步语义(直接拿结果,不是任务句柄)',
    syncAudit.status < 300 && typeof syncData?.score === 'number' && syncData?.taskId != null,
    `HTTP ${syncAudit.status} · score=${syncData?.score}`,
  )

  // ---------- 运行时 2:page_audit 走队列 ----------
  const auditHtml =
    '<html><head><title>异步审计页面</title><meta name="description" content="用于校验异步页面审计的页面"></head>' +
    '<body><h1>异步审计</h1><p>' + '正文内容。'.repeat(80) + '</p></body></html>'
  const queuedAudit = await call('/api/audits', {
    method: 'POST',
    body: JSON.stringify({ html: auditHtml, keyword: '异步审计', project_id: 1, async: true }),
  })
  const auditHandle = unwrap(queuedAudit.json)
  check(
    'POST /api/audits 传 async=true 时只入队并返回任务句柄',
    queuedAudit.status < 300 && !!auditHandle?.taskId && auditHandle?.status === 'queued',
    `taskId=${auditHandle?.taskId} status=${auditHandle?.status} streamUrl=${auditHandle?.streamUrl ?? '-'}`,
  )

  const auditStream = await streamTask(auditHandle.taskId, 90000)
  const auditEvents = auditStream.events
  const auditStages = [...new Set(auditEvents.map((e) => e.stage))]
  check(
    '队列里的审计任务通过 SSE 推送阶段进度(不是只有最终状态)',
    auditEvents.length >= 2,
    auditEvents.length ? `${auditEvents.length} 帧: ${auditStages.join(' → ')}` : '一帧都没收到',
  )
  const lastAuditEvent = auditEvents[auditEvents.length - 1]
  check(
    'SSE 收到审计任务的**终态**帧(否则订阅方会永远停在"执行中",前端只能轮询兜底)',
    !!lastAuditEvent && lastAuditEvent.status === 'completed' && lastAuditEvent.progress === 100,
    lastAuditEvent ? `status=${lastAuditEvent.status} progress=${lastAuditEvent.progress}` : '没有终态帧',
  )

  const auditTask = await waitTerminal(auditHandle.taskId)
  check(
    '队列里的审计任务由 worker 跑到终态',
    auditTask.status === 'completed',
    `status=${auditTask.status} provider=${auditTask.modelProvider ?? '-'} 耗时 ${auditTask.durationMs ?? '-'}ms`,
  )
  check('审计任务的 task_type 是 page_audit', auditTask.taskType === 'page_audit', auditTask.taskType)

  const reportId = auditTask.outputJson?.report_id
  const report = reportId ? unwrap((await call(`/api/audits/${reportId}`)).json) : null
  check(
    '异步审计的产物可从报告里取回(含 categoryScores,与同步路径等价)',
    !!report && typeof report.score === 'number' && !!report.resultJson?.categoryScores,
    report ? `reportId=${reportId} score=${report.score} 分类分 ${Object.keys(report.resultJson.categoryScores).length} 项` : '没有 report_id',
  )

  // ---------- 运行时 3:audit_rewrite 走队列,建议本身要能取回 ----------
  const queuedRewrite = await call('/api/audits/rewrite', {
    method: 'POST',
    body: JSON.stringify({ html: auditHtml, keyword: '异步改写', project_id: 1, async: true }),
  })
  const rewriteHandle = unwrap(queuedRewrite.json)
  check(
    'POST /api/audits/rewrite 支持 async=true',
    queuedRewrite.status < 300 && !!rewriteHandle?.taskId,
    `taskId=${rewriteHandle?.taskId}`,
  )
  const rewriteTask = await waitTerminal(rewriteHandle.taskId)
  const suggestions = rewriteTask.outputJson?.suggestions
  check(
    '异步改写建议落进任务产物(否则异步路径拿不到建议内容)',
    rewriteTask.status === 'completed' && Array.isArray(suggestions) && suggestions.length > 0,
    `${Array.isArray(suggestions) ? suggestions.length : 0} 条建议 · status=${rewriteTask.status}`,
  )

  // ---------- 运行时 4:keyword_expand 走队列,并且真的写进了关键词表 ----------
  const seed = `异步校验词${Date.now().toString().slice(-6)}`
  const queuedExpand = await call('/api/keywords/expand', {
    method: 'POST',
    body: JSON.stringify({ seed, count: 5, project_id: 1, async: true }),
  })
  const expandHandle = unwrap(queuedExpand.json)
  check(
    'POST /api/keywords/expand 支持 async=true',
    queuedExpand.status < 300 && !!expandHandle?.taskId,
    `taskId=${expandHandle?.taskId}`,
  )
  const expandTask = await waitTerminal(expandHandle.taskId)
  const kwList = unwrap((await call('/api/keywords?project_id=1')).json) ?? []
  check(
    '异步扩展的关键词真的落库(产物不只是任务里的一个数字)',
    expandTask.status === 'completed' && kwList.length > 0,
    `任务 status=${expandTask.status} · 项目关键词 ${kwList.length} 条`,
  )

  // ---------- 运行时 5:大纲可异步生成并落成待确认的大纲 ----------
  const queuedOutline = await call('/api/articles/outline', {
    method: 'POST',
    body: JSON.stringify({ keyword: '异步大纲校验', project_id: 1, persist: true, async: true }),
  })
  const outlineHandle = unwrap(queuedOutline.json)
  check(
    'POST /api/articles/outline 支持 async=true',
    queuedOutline.status < 300 && !!outlineHandle?.taskId,
    `taskId=${outlineHandle?.taskId}`,
  )
  const outlineTask = await waitTerminal(outlineHandle.taskId)
  const outlineArticleId = outlineTask.outputJson?.article_id
  const outlineArticle = outlineArticleId
    ? unwrap((await call(`/api/articles/${outlineArticleId}`)).json)
    : null
  check(
    '异步生成的大纲落库为 outline_review(人工门在异步路径同样生效)',
    !!outlineArticle && outlineArticle.status === 'outline_review',
    outlineArticle ? `articleId=${outlineArticleId} status=${outlineArticle.status}` : '任务里没有 article_id',
  )

  // ---------- 运行时 6:大纲重做也能异步(回退之后的"再试一次") ----------
  if (outlineArticleId) {
    const queuedRegen = await call(`/api/articles/${outlineArticleId}/outline`, {
      method: 'POST',
      body: JSON.stringify({ with_rag: false, async: true }),
    })
    const regenHandle = unwrap(queuedRegen.json)
    check(
      'POST /api/articles/:id/outline 支持 async=true(重做大纲不再阻塞请求)',
      queuedRegen.status < 300 && !!regenHandle?.taskId,
      `taskId=${regenHandle?.taskId}`,
    )
    if (regenHandle?.taskId) {
      const regenTask = await waitTerminal(regenHandle.taskId)
      check(
        '异步大纲重做的任务指明了改的是哪篇文章(回读任务即可定位)',
        regenTask.status === 'completed' && Number(regenTask.outputJson?.article_id) === Number(outlineArticleId),
        `status=${regenTask.status} article_id=${regenTask.outputJson?.article_id}`,
      )
    }
  }

  // ---------- 运行时 7:未知类型仍然被挡住 ----------
  const unknown = await call('/api/tasks', {
    method: 'POST',
    body: JSON.stringify({ task_type: 'not_a_real_task_type', payload: {} }),
  })
  check(
    '未知任务类型在入队时就被拒绝(不会留下永不执行的 queued 幽灵任务)',
    unknown.status >= 400,
    `HTTP ${unknown.status}`,
  )

  // 清理:本次落库的待确认大纲本身也是一篇文章,不删会在文章库里越堆越多
  if (outlineArticleId) {
    await call(`/api/articles/${outlineArticleId}`, { method: 'DELETE' })
    console.log(`\n已清理测试数据:大纲文章 #${outlineArticleId}`)
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log('失败项:')
    for (const f of failed) console.log(`  - ${f.name}${f.detail ? ` · ${f.detail}` : ''}`)
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error(`\n校验脚本异常: ${e instanceof Error ? e.message : e}`)
  process.exitCode = 1
})
