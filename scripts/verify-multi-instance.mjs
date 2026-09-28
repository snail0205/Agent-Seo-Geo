/**
 * 多实例与故障转移实测(PRD 11「NestJS、FastAPI、Ollama、Worker 可独立扩容」)。
 *
 * 这是 §11 里最后一条没有实测的承诺。扩容有三处容易"看着能扩、其实扩不了":
 *   1) BFF 多实例:会话/进度如果留在进程内存里,第二个实例就是坏的;
 *   2) ai-service 多实例:客户端只认单个 AI_SERVICE_URL 的话,多起实例没人会用;
 *   3) 实例挂掉时:必须能切到活着的实例,且失败信息要能指出"哪个地址挂了"。
 *
 * 全部用桩 AI 服务跑,不需要 GPU/模型;进程由脚本自己拉起与杀掉,验的是进程级行为。
 *
 * 用法:
 *   node scripts/verify-multi-instance.mjs
 *   KEEP=1 node scripts/verify-multi-instance.mjs   # 保留进程与现场(便于手查)
 */
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdirSync, openSync, closeSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ROOT = fileURLToPath(new URL('../', import.meta.url))
const LOG_DIR = fileURLToPath(new URL('../.tmp-mi-logs/', import.meta.url))
const NESTJS_DIR = `${ROOT}nestjs-api`

const API_A = Number(process.env.MI_API_A || 3010)
const API_B = Number(process.env.MI_API_B || 3011)
// 刻意避开 8100:流水线(ci-local)自己会在 8100 起一个标准桩,撞端口会让本脚本假红
const AI_A = Number(process.env.MI_AI_A || 8120)
const AI_B = Number(process.env.MI_AI_B || 8130)
const TOKEN = process.env.INTERNAL_API_TOKEN || 'dev-internal-token'
const email = process.env.SEOGEO_EMAIL || 'admin@user.com'
const password = process.env.SEOGEO_PASSWORD || '12345678'
const PROJECT_ID = Number(process.env.SEOGEO_PROJECT_ID || 1)
const KEEP = process.env.KEEP === '1'

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}
function info(msg) {
  console.log(`      ${msg}`)
}

function loadDotEnv() {
  const file = `${ROOT}.env`
  let loaded = 0
  try {
    for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim()
      if (!line || line.startsWith('#')) continue
      const eq = line.indexOf('=')
      if (eq <= 0) continue
      const key = line.slice(0, eq).trim()
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || process.env[key] !== undefined) continue
      process.env[key] = line.slice(eq + 1).trim()
      loaded += 1
    }
  } catch {
    /* 没有 .env 就用现有环境变量(CI) */
  }
  return loaded
}

const procs = []
function start(label, scriptPath, { cwd = NESTJS_DIR, env = {} } = {}) {
  mkdirSync(LOG_DIR, { recursive: true })
  const logPath = `${LOG_DIR}${label}-${Date.now()}.log`
  const fd = openSync(logPath, 'a')
  const child = spawn(process.execPath, [scriptPath], {
    cwd,
    env: { ...process.env, ...env },
    // 输出落盘而不是管道:受限环境下管道 spawn 会被拦,落盘也更好排查
    stdio: ['ignore', fd, fd],
  })
  child.on('exit', () => {
    try {
      closeSync(fd)
    } catch {
      /* 已关闭 */
    }
  })
  const handle = { label, child, logPath }
  procs.push(handle)
  return handle
}

async function stop(handle) {
  if (!handle || handle.child.exitCode !== null) return
  handle.child.kill('SIGTERM')
  const deadline = Date.now() + 8000
  while (handle.child.exitCode === null && Date.now() < deadline) await delay(100)
  if (handle.child.exitCode === null) handle.child.kill('SIGKILL')
}

async function stopAll() {
  await Promise.all(procs.map((p) => stop(p)))
}

async function waitFor(url, { timeoutMs = 40000, expect = 200 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) })
      if (res.status === expect) return true
    } catch {
      /* 还没起来 */
    }
    await delay(400)
  }
  return false
}

async function stubCalls(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/__stub/stats`, { signal: AbortSignal.timeout(5000) })
    const json = await res.json()
    const calls = json?.data?.calls ?? {}
    return Object.values(calls).reduce((s, n) => s + Number(n || 0), 0)
  } catch {
    return -1
  }
}

// ---------- 极简 HTTP 客户端:按实例分别持有 Cookie ----------
function makeClient(port) {
  let cookie = ''
  return {
    port,
    async call(path, init = {}) {
      const res = await fetch(`http://127.0.0.1:${port}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', cookie, ...(init.headers || {}) },
      })
      const setCookie = res.headers.getSetCookie?.() ?? []
      if (setCookie.length > 0) cookie = setCookie.map((c) => c.split(';')[0]).join('; ')
      const text = await res.text()
      let json = null
      try {
        json = text ? JSON.parse(text) : null
      } catch {
        /* 保留 text */
      }
      return { status: res.status, json, text }
    },
    setCookie(value) {
      cookie = value
    },
    getCookie() {
      return cookie
    },
  }
}
const unwrap = (p) => (p && typeof p === 'object' && 'data' in p ? p.data : p)

/** 读 SSE 流,收集 progress 帧(与生产前端同一条路径) */
async function streamTask(port, taskId, timeoutMs, cookieHeader) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  const events = []
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/tasks/${taskId}/stream`, {
      headers: { cookie: cookieHeader, accept: 'text/event-stream' },
      signal: ctl.signal,
    })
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
        if (type === 'progress' && data) {
          try {
            events.push(JSON.parse(data))
          } catch {
            /* 心跳 */
          }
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
  return events
}

async function main() {
  const loaded = loadDotEnv()
  console.log(`多实例实测:API ${API_A}/${API_B} · AI 桩 ${AI_A}/${AI_B}${loaded ? `(从 .env 补入 ${loaded} 个变量)` : ''}\n`)

  const aiUrls = `http://127.0.0.1:${AI_A},http://127.0.0.1:${AI_B}`
  const aiEnv = { INTERNAL_API_TOKEN: TOKEN }
  const apiEnv = {
    PORT: '',
    AI_SERVICE_URL: aiUrls,
    INTERNAL_API_TOKEN: TOKEN,
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
    AUTH_DEV_BYPASS: 'false',
  }

  try {
    // ---------- 拉起两个 AI 桩 + 两个 BFF + 一个 worker ----------
    start('stub-a', `${ROOT}scripts/stub-ai-service.mjs`, { cwd: ROOT, env: { ...aiEnv, STUB_PORT: String(AI_A) } })
    start('stub-b', `${ROOT}scripts/stub-ai-service.mjs`, { cwd: ROOT, env: { ...aiEnv, STUB_PORT: String(AI_B) } })
    const stubAOk = await waitFor(`http://127.0.0.1:${AI_A}/healthz`)
    const stubBOk = await waitFor(`http://127.0.0.1:${AI_B}/healthz`)
    check('两个 AI 服务实例同时在线', stubAOk && stubBOk, `:${AI_A} 与 :${AI_B}`)

    start('api-a', 'dist/main.js', { env: { ...apiEnv, PORT: String(API_A) } })
    start('api-b', 'dist/main.js', { env: { ...apiEnv, PORT: String(API_B) } })
    const apiAOk = await waitFor(`http://127.0.0.1:${API_A}/api/auth/status`)
    const apiBOk = await waitFor(`http://127.0.0.1:${API_B}/api/auth/status`)
    check('两个 BFF 实例同时在线(共享同一 PG/Redis)', apiAOk && apiBOk, `:${API_A} 与 :${API_B}`)
    if (!apiAOk || !apiBOk) throw new Error('BFF 实例未就绪')

    start('worker', 'dist/worker.js', {
      env: { ...apiEnv, PORT: '', WORKER_ID: 'mi-w1', WORKER_CONCURRENCY: '1', WORKER_SWEEP_MS: '2000' },
    })

    const A = makeClient(API_A)
    const B = makeClient(API_B)

    // ---------- 1. 会话跨实例 ----------
    const login = await A.call('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
    check('在实例 A 登录成功', login.status === 200, `HTTP ${login.status}`)
    const cookieFromA = A.getCookie()
    B.setCookie(cookieFromA)
    const meOnB = await B.call('/api/auth/me')
    check(
      '同一会话 Cookie 在实例 B 上有效(会话状态在库里,不在进程内存)',
      meOnB.status === 200,
      `B /api/auth/me → HTTP ${meOnB.status} · user=${unwrap(meOnB.json)?.email ?? '—'}`,
    )

    // ---------- 2. 进度跨实例(在 A 入队,在 B 订阅) ----------
    const queued = unwrap(
      (
        await A.call('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({
            task_type: 'serp_search',
            project_id: PROJECT_ID,
            payload: { query: `多实例实测 ${Date.now()}`, limit: 5 },
          }),
        })
      ).json,
    )
    check('在实例 A 入队任务', !!queued?.taskId, `taskId=${queued?.taskId}`)

    // 给 worker 一点时间去消费,但即便已经跑完,B 也应该能通过首帧快照看到终态
    await delay(500)
    const events = await streamTask(API_B, queued.taskId, 60000, cookieFromA)
    const final = events[events.length - 1]
    check(
      '在实例 B 订阅到 A 入队任务的进度(Redis pub/sub + DB 快照跨实例可见)',
      events.length >= 1 && !!final,
      `${events.length} 帧,阶段 ${[...new Set(events.map((e) => e.stage))].join(' → ')}`,
    )
    check('B 上看到的终态是完成', final?.status === 'completed', `最后状态=${final?.status ?? '—'}`)

    const taskOnA = unwrap((await A.call(`/api/tasks/${queued.taskId}`)).json)
    const taskOnB = unwrap((await B.call(`/api/tasks/${queued.taskId}`)).json)
    check(
      '两个实例读到同一任务的同一终态(task 账本在 PG,不在实例里)',
      taskOnA?.status === 'completed' && taskOnB?.status === 'completed' && taskOnA?.attempts === taskOnB?.attempts,
      `A: status=${taskOnA?.status} attempts=${taskOnA?.attempts} · B: status=${taskOnB?.status} attempts=${taskOnB?.attempts}`,
    )

    // ---------- 3. AI 请求在实例间轮询 ----------
    const beforeA = await stubCalls(AI_A)
    const beforeB = await stubCalls(AI_B)
    const rounds = 6
    let ok = 0
    for (let i = 0; i < rounds; i++) {
      const res = await A.call('/api/serp/search', {
        method: 'POST',
        body: JSON.stringify({ query: `轮询验证 ${i}`, limit: 3 }),
      })
      // Nest 的 POST 默认 201,这里只要求 2xx
      if (res.status >= 200 && res.status < 300) ok += 1
    }
    const afterA = await stubCalls(AI_A)
    const afterB = await stubCalls(AI_B)
    const deltaA = afterA - beforeA
    const deltaB = afterB - beforeB
    check(
      `${rounds} 次 AI 调用全部成功`,
      ok === rounds,
      `成功 ${ok}/${rounds}`,
    )
    check(
      'AI 请求在多个实例间轮询(两个实例都真的被用到)',
      deltaA > 0 && deltaB > 0 && Math.abs(deltaA - deltaB) <= rounds,
      `实例 A +${deltaA} · 实例 B +${deltaB}`,
    )

    // ---------- 4. 实例挂掉时故障转移 ----------
    const stubB = procs.find((p) => p.label === 'stub-b')
    await stop(stubB)
    info(`已杀掉 AI 实例 B(:${AI_B})`)
    const beforeA2 = await stubCalls(AI_A)
    let okAfterKill = 0
    for (let i = 0; i < 4; i++) {
      const res = await A.call('/api/serp/search', {
        method: 'POST',
        body: JSON.stringify({ query: `故障转移验证 ${i}`, limit: 3 }),
      })
      if (res.status >= 200 && res.status < 300) okAfterKill += 1
    }
    const afterA2 = await stubCalls(AI_A)
    check(
      '杀掉一个 AI 实例后请求依旧全部成功(切到活着的实例)',
      okAfterKill === 4,
      `成功 ${okAfterKill}/4 · 活着的实例承接了 +${afterA2 - beforeA2} 次调用`,
    )

    // ---------- 5. 恢复后重新纳入轮询 ----------
    start('stub-b2', `${ROOT}scripts/stub-ai-service.mjs`, { cwd: ROOT, env: { ...aiEnv, STUB_PORT: String(AI_B) } })
    const stubB2Ok = await waitFor(`http://127.0.0.1:${AI_B}/healthz`)
    const beforeB2 = await stubCalls(AI_B)
    for (let i = 0; i < 4; i++) {
      await A.call('/api/serp/search', { method: 'POST', body: JSON.stringify({ query: `恢复验证 ${i}`, limit: 3 }) })
    }
    const afterB2 = await stubCalls(AI_B)
    check(
      '实例恢复后重新参与轮询(不需要重启 BFF)',
      stubB2Ok && afterB2 - beforeB2 > 0,
      `恢复的实例 B 承接了 +${afterB2 - beforeB2} 次调用`,
    )

    // ---------- 6. 全部实例挂掉时的错误要能定位 ----------
    await stop(procs.find((p) => p.label === 'stub-a'))
    await stop(procs.find((p) => p.label === 'stub-b2'))
    const dead = await A.call('/api/serp/search', {
      method: 'POST',
      body: JSON.stringify({ query: '全部实例挂掉', limit: 3 }),
    })
    const message = String(unwrap(dead.json)?.message ?? dead.json?.error?.message ?? dead.text ?? '')
    check(
      '全部实例不可用时:请求失败且错误信息点明尝试过哪些地址',
      dead.status >= 500 && message.includes(`127.0.0.1:${AI_A}`) && message.includes(`127.0.0.1:${AI_B}`),
      `HTTP ${dead.status} · ${message.slice(0, 140)}`,
    )
  } finally {
    if (KEEP) {
      info('KEEP=1:保留进程与现场')
    } else {
      await stopAll()
      info('已停止本次拉起的实例')
    }
  }

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log(`失败项: ${failed.map((f) => f.name).join(' ; ')}`)
    process.exitCode = 1
  }
}

main().catch(async (e) => {
  console.error(`多实例实测异常: ${e.message}`)
  await stopAll()
  process.exitCode = 1
})
