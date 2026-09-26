/**
 * 队列并发实测(PRD 11「至少支持 100 个异步抓取或生成任务排队执行」)。
 *
 * 这条要求此前只是纸面承诺:机制在,但从没灌过这么多任务,也没验过多 worker 扩容、
 * 崩溃回收。这里用**真实任务**压,不用假的空转类型。
 *
 * 任务类型选 rag_index(抓取 + 清洗 + 分块 + 向量化),理由是它有独立观察者:
 * 每个任务抓一个只属于它的 URL,由本地 mock 源站计数 —— 任务被重复消费或者漏跑,
 * 计数立刻对不上。这是"不重复消费"唯一可信的证据来源(只看 ai_tasks 的 attempts
 * 无法发现"同一任务被两个 worker 各跑一次")。
 *
 * 四个场景:
 *   1) 100 个任务排队 + 单 worker 抽干:不丢、不重、attempts 全为 1、队列清空;
 *   2) 同样 100 个任务 + 2 个 worker:对比墙钟时间,并断言确实被两个 worker 并行领走;
 *   3) 抽干中途杀掉 worker 再重启:在途任务要么被重放要么被明确标失败,不留幽灵;
 *   4) 伪造一个"死掉的 worker"的租赁标记:巡检要把仍在 queued 的任务捞回来。
 *
 * worker 进程由脚本自己拉起(子进程),所以它同时也在验证进程级行为,而不只是调用
 * 服务里的方法。
 *
 * 用法:
 *   node scripts/verify-queue-concurrency.mjs                # 默认 100 个任务
 *   QUEUE_BATCH=20 node scripts/verify-queue-concurrency.mjs  # CI 里跑小批量
 */
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdirSync, openSync, readFileSync, closeSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const Redis = require('../nestjs-api/node_modules/ioredis')

const base = process.env.API_BASE || 'http://127.0.0.1:3000'
const email = process.env.SEOGEO_EMAIL || 'admin@user.com'
const password = process.env.SEOGEO_PASSWORD || '12345678'
const BATCH = Math.max(5, Number(process.env.QUEUE_BATCH || 100))
const PROJECT_ID = 1
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379'

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}
function info(msg) {
  console.log(`      ${msg}`)
}

let cookie = ''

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

// ---------- mock 源站:每个 URL 一个计数器,重复抓取立刻可见 ----------

async function startSourceServer() {
  const hits = new Map()
  const server = createServer((req, res) => {
    const path = req.url.split('?')[0]
    hits.set(path, (hits.get(path) ?? 0) + 1)
    const title = `源文档 ${path.split('/').pop()}`
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    res.end(
      `<!doctype html><html><head><title>${title}</title>` +
        `<meta name="description" content="${title} 的摘要,用于队列并发实测。"></head>` +
        `<body><h1>${title}</h1><p>${title} 的正文段落,包含足够长度的中文内容以便清洗与分块。</p>` +
        `<h2>小节</h2><p>第二段正文,继续补充内容让分块器能切出至少一个块。</p></body></html>`,
    )
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  return { server, hits, port: server.address().port }
}

// ---------- worker 子进程管理 ----------

const workers = []
const LOG_DIR = fileURLToPath(new URL('../.tmp-queue-logs/', import.meta.url))
const NESTJS_DIR = fileURLToPath(new URL('../nestjs-api/', import.meta.url))

function startWorker(id) {
  mkdirSync(LOG_DIR, { recursive: true })
  const logPath = `${LOG_DIR}${id}-${Date.now()}.log`
  // 用文件而不是管道接 worker 输出:管道在这台机器上会被沙箱拦(spawn EPERM),
  // 而且日志落盘更利于事后核对启动回收行为
  const fd = openSync(logPath, 'a')
  const child = spawn(process.execPath, ['dist/worker.js'], {
    cwd: NESTJS_DIR,
    env: {
      ...process.env,
      WORKER_ID: id,
      WORKER_CONCURRENCY: process.env.WORKER_CONCURRENCY || '1',
      WORKER_SWEEP_MS: process.env.WORKER_SWEEP_MS || '2000',
    },
    stdio: ['ignore', fd, fd],
  })
  const handle = { id, child, logPath, spawnError: null }
  child.on('error', (e) => {
    handle.spawnError = e
    console.error(`worker ${id} 启动失败: ${e.message}`)
  })
  child.on('exit', () => {
    try {
      closeSync(fd)
    } catch {
      /* 已关闭 */
    }
  })
  workers.push(handle)
  return handle
}

function readLog(handle) {
  try {
    return readFileSync(handle.logPath, 'utf8')
  } catch {
    return ''
  }
}

async function stopWorker(handle, { kill = false } = {}) {
  if (!handle || handle.child.exitCode !== null) return
  if (kill) {
    handle.child.kill('SIGKILL')
  } else {
    handle.child.kill('SIGTERM')
  }
  const deadline = Date.now() + 15000
  while (handle.child.exitCode === null && Date.now() < deadline) await delay(100)
}

async function stopAllWorkers() {
  await Promise.all(workers.map((w) => stopWorker(w)))
  workers.length = 0
}

// ---------- 队列观测 ----------

async function stats() {
  return unwrap((await call('/api/tasks/stats')).json)
}

async function taskRow(id) {
  return unwrap((await call(`/api/tasks/${id}`)).json)
}

async function waitQueueEmpty(timeoutMs, { expectWorkers = 0 } = {}) {
  const deadline = Date.now() + timeoutMs
  let last = null
  while (Date.now() < deadline) {
    last = await stats()
    const q = last?.queue
    if (q && q.pending === 0 && q.processing === 0 && q.workers.length >= expectWorkers) return last
    await delay(400)
  }
  return last
}

async function enqueueBatch(sourcePort, count, label) {
  const ids = []
  const positions = []
  const started = Date.now()
  for (let i = 0; i < count; i++) {
    const res = await call('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        task_type: 'rag_index',
        project_id: PROJECT_ID,
        payload: { urls: [`http://127.0.0.1:${sourcePort}/doc/${label}-${i}`], label },
      }),
    })
    const data = unwrap(res.json)
    if (!data?.taskId) throw new Error(`入队失败 ${res.status}: ${res.text.slice(0, 200)}`)
    ids.push(data.taskId)
    positions.push(data.queuePosition)
  }
  return { ids, positions, enqueueMs: Date.now() - started }
}

async function auditBatch(ids, hits, { labelPrefix }) {
  const rows = []
  for (const id of ids) rows.push(await taskRow(id))
  const completed = rows.filter((r) => r.status === 'completed').length
  const failed = rows.filter((r) => r.status === 'failed').length
  const other = rows.filter((r) => r.status !== 'completed' && r.status !== 'failed')
  const attempts = rows.map((r) => r.attempts ?? 0)
  const oneAttempt = attempts.filter((a) => a === 1).length
  const startingCounts = rows.map((r) => (r.stages ?? []).filter((s) => s.stage === 'starting').length)
  const singleStart = startingCounts.filter((c) => c === 1).length
  const urls = [...hits.keys()].filter((p) => p.includes(labelPrefix))
  const hitCounts = urls.map((u) => hits.get(u))
  return {
    rows,
    completed,
    failed,
    other: other.map((r) => `${r.id}:${r.status}`),
    oneAttempt,
    singleStart,
    maxAttempts: Math.max(...attempts, 0),
    urls: urls.length,
    hitTotal: hitCounts.reduce((s, n) => s + n, 0),
    hitMax: Math.max(...hitCounts, 0),
    hitMin: Math.min(...hitCounts, Number.MAX_SAFE_INTEGER),
  }
}

/** 桩 AI 服务可以调大"推理耗时",让并发场景有可观测的在途窗口;真实服务不动 */
async function aiServiceInfo() {
  const base = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8100').replace(/\/+$/, '')
  try {
    const res = await fetch(`${base}/healthz`)
    const json = await res.json()
    return { isStub: String(json?.service ?? '').includes('stub'), service: json?.service ?? null }
  } catch {
    return { isStub: false, service: null }
  }
}

async function setStubLatency(ms) {
  const base = (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8100').replace(/\/+$/, '')
  try {
    await fetch(`${base}/__stub/config`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ latency_ms: ms }),
    })
    return true
  } catch {
    return false
  }
}

async function main() {
  const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 2 })
  const source = await startSourceServer()
  const ai = await aiServiceInfo()

  const raw = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (raw.status !== 200) throw new Error(`登录失败 ${raw.status}`)
  cookie = (raw.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')

  console.log(`队列并发实测:每批 ${BATCH} 个 rag_index 任务,mock 源站 http://127.0.0.1:${source.port}\n`)

  try {
    await stopAllWorkers()
    // 把队列清干净再开始:残留任务会污染"100 个"这个数字
    await redis.del('seogeo:q:ai:pending')
    const dirty = await redis.keys('seogeo:q:ai:processing:*')
    for (const k of dirty) await redis.del(k)
    await redis.del('seogeo:q:ai:lease')

    // ---------- 场景 1:100 个任务排队 + 单 worker 抽干 ----------
    const batch1 = await enqueueBatch(source.port, BATCH, 'single')
    const queuedStats = await stats()
    const depths = batch1.positions
    check(
      `1a ${BATCH} 个任务全部入队成功且立刻返回(无 worker 时排队深度线性增长)`,
      batch1.ids.length === BATCH && depths[0] === 1 && depths[depths.length - 1] === BATCH,
      `入队总耗时 ${batch1.enqueueMs}ms(平均 ${Math.round(batch1.enqueueMs / BATCH)}ms/个),深度 ${depths[0]} → ${depths[BATCH - 1]}`,
    )
    check(
      '1b 队列水位如实反映积压(PRD 11 可观测性)',
      queuedStats?.queue?.pending === BATCH,
      `pending=${queuedStats?.queue?.pending} processing=${queuedStats?.queue?.processing} workers=${queuedStats?.queue?.workers?.length ?? 0}`,
    )

    const w1 = startWorker('w1')
    const drainStart = Date.now()
    const after1 = await waitQueueEmpty(30 * 60 * 1000, { expectWorkers: 1 })
    const drain1Ms = Date.now() - drainStart
    const audit1 = await auditBatch(batch1.ids, source.hits, { labelPrefix: 'single-' })
    check(
      `1c 单 worker(并发 1)抽干 ${BATCH} 个任务,无一丢失`,
      audit1.completed === BATCH,
      `completed=${audit1.completed} failed=${audit1.failed} 其他=${audit1.other.length} 墙钟 ${(drain1Ms / 1000).toFixed(1)}s(平均 ${Math.round(drain1Ms / BATCH)}ms/任务)`,
    )
    check(
      '1d 每个任务只执行一次(attempts 全为 1,时间线只有一个 starting)',
      audit1.oneAttempt === BATCH && audit1.singleStart === BATCH,
      `attempts=1 的 ${audit1.oneAttempt}/${BATCH},starting 恰好 1 次的 ${audit1.singleStart}/${BATCH}`,
    )
    check(
      '1e 独立观察者(mock 源站)确认每个 URL 恰好被抓取 1 次',
      audit1.urls === BATCH && audit1.hitTotal === BATCH && audit1.hitMax === 1,
      `${audit1.urls} 个 URL 共被抓取 ${audit1.hitTotal} 次(单 URL 最多 ${audit1.hitMax} 次)`,
    )
    check(
      '1f 抽干后队列与在途列表都为空(没有孤儿 id 留在 Redis)',
      after1?.queue?.pending === 0 && after1?.queue?.processing === 0,
      `pending=${after1?.queue?.pending} processing=${after1?.queue?.processing} replicas=${JSON.stringify(after1?.queue?.replicas)}`,
    )
    await stopAllWorkers()

    // ---------- 场景 2:两个 worker 并行扩 ----------
    // 桩服务快到毫秒级时,"两个 worker 同时持有任务"的窗口会短于采样间隔,于是明明并行却采不到。
    // 这里只在确认对面是桩时把推理耗时调大,让窗口宽于人眼可观测的尺度(真实服务不动)。
    const widened = ai.isStub ? await setStubLatency(120) : false
    if (ai.isStub) info(`检测到桩 AI 服务:把模拟耗时调到 ${widened ? '120ms' : '失败'} 以放宽在途窗口`)
    const batch2 = await enqueueBatch(source.port, BATCH, 'multi')
    startWorker('w1')
    startWorker('w2')
    const parallelStart = Date.now()
    let bothBusy = false
    const observed = { w1: 0, w2: 0 }
    const drainDeadline = Date.now() + 30 * 60 * 1000
    while (Date.now() < drainDeadline) {
      const s = await stats()
      const reps = s?.queue?.replicas ?? {}
      // 在途列表是按「槽位」命名的(w1#1),按实例前缀汇总才知道每个 worker 领了多少
      const busy = { w1: 0, w2: 0 }
      for (const [key, n] of Object.entries(reps)) {
        const owner = key.split('#')[0]
        if (owner in busy) busy[owner] += n
      }
      observed.w1 = Math.max(observed.w1, busy.w1)
      observed.w2 = Math.max(observed.w2, busy.w2)
      if (busy.w1 >= 1 && busy.w2 >= 1) bothBusy = true
      if (s?.queue?.pending === 0 && s?.queue?.processing === 0) break
      await delay(40)
    }
    const drain2Ms = Date.now() - parallelStart
    if (ai.isStub) await setStubLatency(0)
    const audit2 = await auditBatch(batch2.ids, source.hits, { labelPrefix: 'multi-' })
    check(
      `2a 两个 worker 同时都在消费(实测并发度 ≥2)`,
      bothBusy,
      `观测到单 worker 在途峰值 w1=${observed.w1} w2=${observed.w2}`,
    )
    check(
      `2b 双 worker 抽干 ${BATCH} 个任务,同样不丢不重`,
      audit2.completed === BATCH && audit2.oneAttempt === BATCH && audit2.hitTotal === BATCH && audit2.hitMax === 1,
      `墙钟 ${(drain2Ms / 1000).toFixed(1)}s vs 单 worker ${(drain1Ms / 1000).toFixed(1)}s,加速 ${(drain1Ms / Math.max(drain2Ms, 1)).toFixed(2)}x`,
    )
    await stopAllWorkers()

    // ---------- 场景 3:抽干中途杀掉 worker 再重启 ----------
    const batch3 = await enqueueBatch(source.port, Math.max(10, Math.min(30, Math.round(BATCH / 3))), 'crash')
    const w3 = startWorker('w-crash')
    // 等它真正开始干活再杀,否则测不到"执行中被中断"
    const crashDeadline = Date.now() + 60000
    while (Date.now() < crashDeadline) {
      const s = await stats()
      if ((s?.queue?.processing ?? 0) >= 1) break
      await delay(100)
    }
    await delay(700)
    await stopWorker(w3, { kill: true })
    const afterKill = await taskRow(batch3.ids[0])
    const killedAt = new Date().toISOString()
    info(`杀掉 w-crash(此刻第一个任务状态 ${afterKill?.status} attempts=${afterKill?.attempts})`)
    const w3b = startWorker('w-crash')
    const after3 = await waitQueueEmpty(30 * 60 * 1000, { expectWorkers: 1 })
    const audit3 = await auditBatch(batch3.ids, source.hits, { labelPrefix: 'crash-' })
    check(
      '3a worker 被杀后重启:任务全部有明确终态(不留 running 幽灵)',
      audit3.completed + audit3.failed === batch3.ids.length && audit3.other.length === 0,
      `completed=${audit3.completed} failed=${audit3.failed} 仍非终态=${audit3.other.length}${audit3.other.length ? ` (${audit3.other.join(',')})` : ''}`,
    )
    check(
      '3b 被中断的任务没有重复抓取源站(不重放已开始的活)',
      audit3.hitMax <= 1 && audit3.hitTotal <= batch3.ids.length,
      `${audit3.urls} 个 URL 共 ${audit3.hitTotal} 次抓取(单 URL 最多 ${audit3.hitMax} 次)`,
    )
    const interrupted = audit3.rows.filter((r) => r.status === 'failed')
    check(
      '3c 被中断的任务给出了可操作的失败原因',
      interrupted.length === 0 || interrupted.every((r) => String(r.errorMessage ?? '').includes('重启导致任务中断')),
      interrupted.length === 0
        ? '本次没有任务在执行中被切断(杀进程时刚好在两次任务之间)'
        : `失败原因示例:${String(interrupted[0].errorMessage).slice(0, 60)}…`,
    )
    check(
      '3d 重启后队列清空,可继续服务',
      after3?.queue?.pending === 0 && after3?.queue?.processing === 0,
      `pending=${after3?.queue?.pending} processing=${after3?.queue?.processing}`,
    )
    info(`重启日志:${(readLog(w3b).match(/[^\n]*w-crash[^\n]*/) ?? ['(日志未捕获,worker 可能仍在启动中)'])[0].trim()}`)
    await stopAllWorkers()

    // ---------- 场景 4:伪造僵尸 worker,验证巡检回收 ----------
    const batch4 = await enqueueBatch(source.port, 5, 'zombie')
    // 把任务从 pending 挪进一个"已经死掉的 worker"名下,并把租赁时间戳做旧 2 小时
    const staleLease = Date.now() - 2 * 60 * 60 * 1000
    for (const id of batch4.ids) {
      await redis.lrem('seogeo:q:ai:pending', 1, String(id))
      await redis.lpush('seogeo:q:ai:processing:dead-worker', String(id))
      await redis.zadd('seogeo:q:ai:lease', staleLease, String(id))
    }
    const beforeReclaim = await stats()
    startWorker('w-reclaim')
    const after4 = await waitQueueEmpty(10 * 60 * 1000, { expectWorkers: 1 })
    const audit4 = await auditBatch(batch4.ids, source.hits, { labelPrefix: 'zombie-' })
    check(
      '4a 巡检把死在别的 worker 名下的任务捞回并执行完',
      audit4.completed === batch4.ids.length,
      `僵尸名下 ${beforeReclaim?.queue?.processing} 个 → completed ${audit4.completed}/${batch4.ids.length}`,
    )
    check(
      '4b 回收后 dead-worker 名下的在途列表与租赁集合都被清理',
      (await redis.llen('seogeo:q:ai:processing:dead-worker')) === 0 && (await redis.zcard('seogeo:q:ai:lease')) === 0,
      `processing:dead-worker=${await redis.llen('seogeo:q:ai:processing:dead-worker')} lease=${await redis.zcard('seogeo:q:ai:lease')}`,
    )
    check(
      '4c 回收不产生重复抓取',
      audit4.hitTotal === batch4.ids.length && audit4.hitMax === 1,
      `${audit4.hitTotal} 次抓取 / ${batch4.ids.length} 个任务`,
    )
  } finally {
    await stopAllWorkers()
    source.server.close()
    await redis.quit()
    // 清理这批任务写进素材库的分块(documents 表),任务行保留作为实测证据
    await call('/api/articles/rag/clear', { method: 'POST', body: JSON.stringify({ project_id: PROJECT_ID }) })
  }

  console.log(`\n队列实测完成:${results.filter((r) => r.ok).length}/${results.length}`)
  console.log('(worker 日志留在 .tmp-queue-logs/,任务行保留在任务中心作为实测证据;素材库已清理)')
  const failed = results.filter((r) => !r.ok)
  if (failed.length) {
    console.log(`失败项: ${failed.map((f) => f.name).join(' ; ')}`)
    process.exitCode = 1
  }
}

main().catch((e) => {
  console.error(`队列实测异常: ${e.message}`)
  void stopAllWorkers()
  process.exitCode = 1
})
