/**
 * A2「人工审核门」校验(PRD 7.4)。
 *
 * 修的两个毛病:
 *   1) 大纲节点根本没有服务端门 —— POST /articles/outline 只调模型、不落库、不阻塞,
 *      所谓"人工确认大纲"只是前端内存里的一个交互,刷新即失效、事后无法追溯;
 *   2) 待审核任务在任务中心只有一行提示文字,没有继续/回退动作;整条链路也**没有回退**。
 *
 * 校验链路走的是真实 HTTP + 真实数据库:
 *   大纲落库(outline_review) → 门真的挡住后续节点 → 确认/驳回/回退/重做各自的状态与留痕
 *   → 生成一篇低分文章拿到 pending_review 任务 → 任务视图给出审核动作
 *   → 执行审核后任务不再是 pending_review(否则告警与筛选会永远把它当"没人管")。
 *
 * 用法:
 *   node scripts/verify-review-gate.mjs
 *   API_BASE=http://127.0.0.1:3000 DATABASE_URL=postgresql://... node scripts/verify-review-gate.mjs
 *
 * 跑完会删掉本次创建的文章(含留痕),不在文章库里留测试数据。
 */
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { Client } = require('../nestjs-api/node_modules/pg')

const base = process.env.API_BASE || 'http://127.0.0.1:3000'
const email = process.env.SEOGEO_EMAIL || 'admin@user.com'
const password = process.env.SEOGEO_PASSWORD || '12345678'
const databaseUrl = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/seogeo'
/** 桩 AI 服务地址:用于把 SEO 自检分压到阈值以下(不伪造库状态) */
const aiBase = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8100').split(',')[0].trim()
const internalToken = process.env.INTERNAL_API_TOKEN || 'dev-internal-token'

let cookie = ''
let db = null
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
  return { status: res.status, json, text, error: json?.error?.message ?? null }
}

function unwrap(payload) {
  return payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
}

async function getArticle(id) {
  const res = await call(`/api/articles/${id}`)
  if (res.status >= 300) throw new Error(`读取文章 ${id} 失败: ${res.text.slice(0, 200)}`)
  return unwrap(res.json)
}

async function getTask(id) {
  const res = await call(`/api/tasks/${id}`)
  if (res.status >= 300) throw new Error(`读取任务 ${id} 失败: ${res.text.slice(0, 200)}`)
  return unwrap(res.json)
}

/** 直接看库里的留痕:审核门的价值有一半在"事后能查" */
async function revisionKinds(articleId) {
  const r = await db.query(
    'SELECT kind, notes, created_at FROM article_revisions WHERE article_id = $1 ORDER BY id ASC',
    [articleId],
  )
  return r.rows
}

/** 把桩的 SEO 自检分调到阈值以下,得到一篇会转人工审核的文章 */
async function setStubAuditScore(score) {
  const res = await fetch(`${aiBase.replace(/\/+$/, '')}/__stub/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': internalToken },
    body: JSON.stringify({ audit_score: score }),
  })
  if (!res.ok) throw new Error(`无法设置桩审计分(${res.status}):该脚本需要桩 AI 服务`)
  return unwrap(await res.json())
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

  db = new Client({ connectionString: databaseUrl })
  await db.connect()

  const projects = unwrap((await call('/api/projects')).json) ?? []
  const projectId = Array.isArray(projects) && projects[0]?.id ? projects[0].id : 1
  console.log(`已登录 ${email} · 项目 #${projectId}\n`)

  // ---------- 1. 大纲落库为人工门 ----------
  console.log('— 大纲节点的人工门 —')
  const keyword = `审核门校验${Date.now().toString().slice(-6)}`
  const outlineRes = await call('/api/articles/outline', {
    method: 'POST',
    body: JSON.stringify({ keyword, project_id: projectId, persist: true }),
  })
  const outlineData = unwrap(outlineRes.json)
  const articleId = outlineData?.articleId
  check(
    '大纲可落库为待确认状态(persist=true)',
    outlineRes.status < 300 && !!articleId && outlineData?.status === 'outline_review',
    `articleId=${articleId} status=${outlineData?.status}`,
  )

  let article = await getArticle(articleId)
  const sections = article.outlineJson?.sections ?? []
  check(
    '大纲文章已存结构且**没有**正文(还没生成就不该有内容)',
    article.status === 'outline_review' && sections.length > 0 && !article.contentHtml,
    `status=${article.status} · sections=${sections.length} · contentHtml=${article.contentHtml ? '有' : '无'}`,
  )
  check(
    '大纲阶段不冒充 AI 生成内容(合规统计不应虚高)',
    article.aiGenerated === false,
    `aiGenerated=${article.aiGenerated}`,
  )

  const blocked = await call(`/api/articles/${articleId}/submit`, { method: 'POST' })
  check(
    '人工门真的挡住了后续节点(未确认大纲不能直接送审)',
    blocked.status === 400,
    `HTTP ${blocked.status} · ${blocked.error ?? ''}`,
  )

  const badRollback = await call(`/api/articles/${articleId}/rollback`, { method: 'POST', body: '{}' })
  check(
    '大纲节点没有"上一节点",回退被明确拒绝',
    badRollback.status === 400,
    `HTTP ${badRollback.status} · ${badRollback.error ?? ''}`,
  )

  // ---------- 2. 确认大纲 ----------
  const approved = await call(`/api/articles/${articleId}/review`, {
    method: 'POST',
    body: JSON.stringify({ action: 'approve' }),
  })
  const afterApprove = unwrap(approved.json)
  check(
    '确认大纲后进入 draft(可以开始生成正文)',
    approved.status < 300 && afterApprove?.status === 'draft',
    `HTTP ${approved.status} · status=${afterApprove?.status}`,
  )

  // ---------- 3. 回退(PRD 7.4「人工继续或回退」) ----------
  await call(`/api/articles/${articleId}/submit`, { method: 'POST' })
  const midState = await getArticle(articleId)
  const rolled = await call(`/api/articles/${articleId}/rollback`, {
    method: 'POST',
    body: JSON.stringify({ note: '结构需要重排' }),
  })
  const afterRollback = unwrap(rolled.json)
  check(
    '回退把正文审核退回大纲节点(内容保留,不必整篇重生成)',
    midState.status === 'in_review' && rolled.status < 300 && afterRollback?.status === 'outline_review',
    `${midState.status} → ${afterRollback?.status}`,
  )

  // ---------- 4. 驳回必须填意见 ----------
  const rejectedNoNote = await call(`/api/articles/${articleId}/review`, {
    method: 'POST',
    body: JSON.stringify({ action: 'reject' }),
  })
  check('大纲驳回必须填写意见(否则无法追溯为什么推翻)', rejectedNoNote.status === 400, `HTTP ${rejectedNoNote.status}`)

  const rejected = await call(`/api/articles/${articleId}/review`, {
    method: 'POST',
    body: JSON.stringify({ action: 'reject', note: '选题与搜索意图不符' }),
  })
  const afterReject = unwrap(rejected.json)
  check(
    '带意见的驳回生效',
    rejected.status < 300 && afterReject?.status === 'rejected',
    `status=${afterReject?.status} · note=${afterReject?.reviewNotes ?? '-'}`,
  )

  // ---------- 5. 回退之后重做大纲 ----------
  const regen = await call(`/api/articles/${articleId}/outline`, {
    method: 'POST',
    body: JSON.stringify({ with_rag: false }),
  })
  const regenData = unwrap(regen.json)
  check(
    '可以在被驳回的文章上重做大纲',
    regen.status < 300 && (regenData?.outline?.sections?.length ?? 0) > 0,
    `${regenData?.outline?.sections?.length ?? 0} 节 · taskId=${regenData?.taskId}`,
  )
  const afterRegen = await getArticle(articleId)
  // 注意:Postgres 的 jsonb **不保留键顺序**,直接比 JSON.stringify 会假红。
  // 这里收敛成"结构等价"的投影再比。
  const shape = (sections) =>
    JSON.stringify((sections ?? []).map((s) => ({ type: s.type, text: s.text })))
  check(
    '重做后的大纲已写回文章(不是只返回给前端)',
    shape(afterRegen.outlineJson?.sections) === shape(regenData?.outline?.sections) &&
      (afterRegen.outlineJson?.sections?.length ?? 0) > 0,
    `sections=${afterRegen.outlineJson?.sections?.length ?? 0}`,
  )

  // ---------- 6. 留痕 ----------
  const kinds = (await revisionKinds(articleId)).map((r) => r.kind)
  const expectKinds = ['outline_approve', 'rollback', 'outline_reject', 'outline_regenerate']
  const missingKinds = expectKinds.filter((k) => !kinds.includes(k))
  check(
    '每一步审核动作都留痕(可事后回答"谁在什么时候动了哪一步")',
    missingKinds.length === 0,
    missingKinds.length ? `缺少留痕: ${missingKinds.join(', ')}` : kinds.join(' → '),
  )

  // ---------- 7. 正文侧人工门与任务联动 ----------
  console.log('\n— 正文审核门与任务联动 —')
  const prevScore = (await setStubAuditScore(60))?.audit_score
  check('已把桩的 SEO 自检分压到阈值以下(得到会转人工的文章)', prevScore === 60, `audit_score=${prevScore}`)

  const gen = await call('/api/articles', {
    method: 'POST',
    body: JSON.stringify({
      keyword: `${keyword}-正文`,
      outline: regenData?.outline ?? afterRegen.outlineJson,
      project_id: projectId,
    }),
  })
  const genData = unwrap(gen.json)
  const contentTaskId = genData?.taskId
  const contentArticleId = genData?.article?.id
  check(
    '低分文章自动转人工审核(pendingReview=true)',
    gen.status < 300 && genData?.pendingReview === true && !!contentArticleId,
    `articleId=${contentArticleId} seo=${genData?.seo?.score} taskId=${contentTaskId}`,
  )

  const task = await getTask(contentTaskId)
  check(
    '任务记录停在 pending_review',
    task.status === 'pending_review',
    `status=${task.status} stage=${task.stage}`,
  )
  check(
    '任务视图暴露 articleId(任务中心据此就地审核,不必自己去文章库找)',
    Number(task.articleId) === Number(contentArticleId),
    `articleId=${task.articleId}`,
  )
  const actions = (task.review?.actions ?? []).map((a) => a.action)
  check(
    '任务视图给出三种审核动作(通过 / 回退 / 驳回)',
    !!task.review && actions.includes('approve') && actions.includes('rollback') && actions.includes('reject'),
    actions.join(', ') || '没有 review 块',
  )
  check(
    '驳回在动作列表里被标记为必须填意见',
    (task.review?.actions ?? []).find((a) => a.action === 'reject')?.requiresNote === true,
    JSON.stringify(task.review?.actions ?? []),
  )

  // 审核前先记下告警页的待审核计数:裁决之后它必须减 1,否则"待人工审核"会永远清不掉
  const pendingAlertCount = async () => {
    const alerts = unwrap((await call(`/api/alerts?project_id=${projectId}`)).json)
    const item = (alerts?.alerts ?? []).find((a) => a.code === 'pending_review')
    return Number(item?.metric ?? 0)
  }
  const beforeCount = await pendingAlertCount()

  // 非法跳转:已审核通过的文章不能再"通过"一次
  const review = await call(`/api/articles/${contentArticleId}/review`, {
    method: 'POST',
    body: JSON.stringify({ action: 'approve' }),
  })
  check('审核通过生效', review.status < 300, `HTTP ${review.status} · status=${unwrap(review.json)?.status}`)
  const twice = await call(`/api/articles/${contentArticleId}/review`, {
    method: 'POST',
    body: JSON.stringify({ action: 'approve' }),
  })
  check(
    '状态机拒绝非法重复动作(approved 不能再通过)',
    twice.status === 400,
    `HTTP ${twice.status} · ${twice.error ?? ''}`,
  )

  const settled = await getTask(contentTaskId)
  check(
    '审核之后任务不再停在 pending_review(否则告警与筛选会永远显示"没人管")',
    settled.status === 'completed' && String(settled.stage ?? '').startsWith('review'),
    `status=${settled.status} stage=${settled.stage}`,
  )

  const afterCount = await pendingAlertCount()
  check(
    '告警页的待审核计数随裁决下降(告警是可信的,不是只增不减)',
    beforeCount > 0 && afterCount === beforeCount - 1,
    `裁决前 ${beforeCount} → 裁决后 ${afterCount}`,
  )

  await setStubAuditScore(85)

  // ---------- 8. 确认大纲后就地生成正文 ----------
  // 大纲门此前是断链:大纲能落库、能确认,但确认之后这篇文章永远拿不到正文 ——
  // 没有任何入口在同一行上生成,POST /articles 只会另建一篇。
  // 且非法请求(未确认大纲 / 已有正文)必须在**调用模型之前**就被拒,不能白烧一次生成。
  console.log('\n— 确认大纲后就地生成正文 —')
  const bodyKeyword = `${keyword}-就地生成`
  const outlineForBody = await call('/api/articles/outline', {
    method: 'POST',
    body: JSON.stringify({ keyword: bodyKeyword, project_id: projectId, persist: true }),
  })
  const bodyArticleId = unwrap(outlineForBody.json)?.articleId
  check('第二篇大纲落库为待确认状态', outlineForBody.status < 300 && !!bodyArticleId, `articleId=${bodyArticleId}`)

  await call(`/api/articles/${bodyArticleId}/review`, { method: 'POST', body: JSON.stringify({ action: 'approve' }) })
  const confirmed = await getArticle(bodyArticleId)
  check(
    '确认后进入 draft 且仍然没有正文',
    confirmed.status === 'draft' && !confirmed.contentHtml,
    `status=${confirmed.status} · contentHtml=${confirmed.contentHtml ? '有' : '无'}`,
  )

  // 未确认大纲就写正文 = 绕过大纲门,必须 400
  const unconfirmed = await call('/api/articles/outline', {
    method: 'POST',
    body: JSON.stringify({ keyword: `${keyword}-未确认`, project_id: projectId, persist: true }),
  })
  const gateArticleId = unwrap(unconfirmed.json)?.articleId
  const tooEarly = await call('/api/articles', {
    method: 'POST',
    body: JSON.stringify({
      article_id: gateArticleId,
      keyword: `${keyword}-未确认`,
      outline: unwrap(unconfirmed.json)?.outline,
      project_id: projectId,
    }),
  })
  check(
    '未确认大纲就写正文被拒(大纲门不是摆设)',
    tooEarly.status === 400,
    `HTTP ${tooEarly.status} · ${tooEarly.error ?? ''}`,
  )

  const bodyGen = await call('/api/articles', {
    method: 'POST',
    body: JSON.stringify({
      article_id: bodyArticleId,
      keyword: bodyKeyword,
      outline: confirmed.outlineJson,
      project_id: projectId,
    }),
  })
  const bodyGenData = unwrap(bodyGen.json)
  check(
    '正文写进同一篇,而不是另建一行',
    bodyGen.status < 300 && Number(bodyGenData?.article?.id) === Number(bodyArticleId),
    `返回 articleId=${bodyGenData?.article?.id} · 期望 ${bodyArticleId}`,
  )
  const filled = await getArticle(bodyArticleId)
  check(
    '文章真的有正文了(断链已通)',
    typeof filled.contentHtml === 'string' && filled.contentHtml.length > 0,
    `contentHtml=${filled.contentHtml?.length ?? 0} 字符 · status=${filled.status}`,
  )

  // 再点一次不能静默覆盖已生成的正文(等价于覆盖人工编辑)
  const overwrite = await call('/api/articles', {
    method: 'POST',
    body: JSON.stringify({
      article_id: bodyArticleId,
      keyword: bodyKeyword,
      outline: filled.outlineJson,
      project_id: projectId,
    }),
  })
  check(
    '已有正文时拒绝就地生成(避免覆盖人工编辑)',
    overwrite.status === 400,
    `HTTP ${overwrite.status} · ${overwrite.error ?? ''}`,
  )

  // 清理:与其它校验脚本一致,跑完不把测试数据留在文章库里(用户看的是真实内容列表)
  const created = [articleId, contentArticleId, bodyArticleId, gateArticleId].filter(
    (x) => Number.isFinite(Number(x)) && Number(x) > 0,
  )
  for (const id of created) await call(`/api/articles/${id}`, { method: 'DELETE' })
  console.log(`\n已清理测试数据:${created.length} 篇文章(含其审核留痕)`)

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log('失败项:')
    for (const f of failed) console.log(`  - ${f.name}${f.detail ? ` · ${f.detail}` : ''}`)
    process.exitCode = 1
  }
}

main()
  .catch((e) => {
    console.error(`\n校验脚本异常: ${e instanceof Error ? e.message : e}`)
    process.exitCode = 1
  })
  .finally(async () => {
    if (db) await db.end().catch(() => {})
  })
