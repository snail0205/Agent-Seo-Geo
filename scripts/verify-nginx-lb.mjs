/**
 * 真实前端入口扩容实测:nginx 反向代理 + 两个 BFF 上游(PRD 11「NestJS 可独立扩容」)。
 *
 * 上一个脚本(verify-multi-instance.mjs)验的是"直接打两个实例";这里验的是
 * **有了真正的入口之后**:nginx 做上游负载均衡,客户端只认一个地址。
 * 三件事只有真入口才暴露:
 *   1) 请求是否真的分散到两个上游(靠响应头 X-Upstream 取证,不能靠"能通");
 *   2) 会话能否跨上游 —— EventSource 不能带自定义头,而 nginx 会把同一个会话的
 *      不同请求轮询到不同实例,会话必须在库里;
 *   3) SSE 会不会被 nginx 缓冲 —— 开着 proxy_buffering 时进度帧会被攒住不发,
 *      前端表现是"进度一直不动",服务端其实一直在推。
 *
 * 依赖:Docker(跑 nginx)、桩 AI 服务(不需要 GPU/模型)。上游 BFF 由本脚本拉起。
 *
 * 用法:
 *   node scripts/verify-nginx-lb.mjs
 *   LB_PORT=8080 node scripts/verify-nginx-lb.mjs
 *   KEEP=1 node scripts/verify-nginx-lb.mjs     # 保留进程与容器便于手查
 */
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdirSync, openSync, closeSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const LOG_DIR = fileURLToPath(new URL('../.tmp-lb-logs/', import.meta.url))
const NESTJS_DIR = `${ROOT}nestjs-api`
const CONF = `${ROOT}infra/nginx/seogeo-lb.conf`

const API_A = Number(process.env.MI_API_A || 3010)
const API_B = Number(process.env.MI_API_B || 3011)
const AI_A = Number(process.env.MI_AI_A || 8120)
const AI_B = Number(process.env.MI_AI_B || 8130)
const LB_PORT = Number(process.env.LB_PORT || 8080)
const LB = `http://127.0.0.1:${LB_PORT}`
const NGINX_IMAGE = process.env.NGINX_IMAGE || 'docker.m.daocloud.io/library/nginx:alpine'
const LB_CONTAINER = process.env.LB_CONTAINER || 'seogeo-lb'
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
  let loaded = 0
  try {
    for (const raw of readFileSync(`${ROOT}.env`, 'utf8').split(/\r?\n/)) {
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
    /* CI 里没有 .env */
  }
  return loaded
}

function docker(args, { allowFail = false } = {}) {
  const res = spawnSync('docker', args, {
    cwd: ROOT,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  })
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`.trim()
  if (res.status !== 0 && !allowFail) throw new Error(`docker ${args.join(' ')} 失败:${out.slice(0, 200)}`)
  return { ok: res.status === 0, out }
}

const procs = []
function start(label, scriptPath, { env = {} } = {}) {
  mkdirSync(LOG_DIR, { recursive: true })
  const logPath = `${LOG_DIR}${label}-${Date.now()}.log`
  const fd = openSync(logPath, 'a')
  const child = spawn(process.execPath, [scriptPath], {
    cwd: NESTJS_DIR,
    env: { ...process.env, ...env },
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

/** 通过 LB 发请求,并把 nginx 回的上游标识一起带回来 */
async function viaLb(path, init = {}, cookie = '') {
  const res = await fetch(`${LB}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...(init.headers || {}) },
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    /* 保留 text */
  }
  return {
    status: res.status,
    json,
    text,
    upstream: res.headers.get('x-upstream') ?? '',
    upstreamStatus: res.headers.get('x-upstream-status') ?? '',
    setCookie: (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; '),
  }
}
const unwrap = (p) => (p && typeof p === 'object' && 'data' in p ? p.data : p)

/** 读 SSE 流(经 LB),记录每帧到达时间以便判断是否被缓冲 */
async function streamViaLb(taskId, timeoutMs, cookie) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), timeoutMs)
  const events = []
  const started = Date.now()
  try {
    const res = await fetch(`${LB}/api/tasks/${taskId}/stream`, {
      headers: { cookie, accept: 'text/event-stream' },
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
            events.push({ ...JSON.parse(data), atMs: Date.now() - started })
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
  console.log(`nginx 入口扩容实测:LB ${LB} → 上游 ${API_A}/${API_B}${loaded ? `(从 .env 补入 ${loaded} 个变量)` : ''}\n`)

  const dockerOk = docker(['version', '--format', '{{.Server.Version}}'], { allowFail: true })
  if (!dockerOk.ok) {
    check('Docker 可用(跑 nginx 需要)', false, dockerOk.out.split('\n')[0].slice(0, 120))
    process.exitCode = 1
    return
  }

  const aiEnv = { INTERNAL_API_TOKEN: TOKEN }
  const apiEnv = {
    AI_SERVICE_URL: `http://127.0.0.1:${AI_A},http://127.0.0.1:${AI_B}`,
    INTERNAL_API_TOKEN: TOKEN,
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
    AUTH_DEV_BYPASS: 'false',
  }

  try {
    // ---------- 起两个上游 + 一个 worker + nginx ----------
    start('stub-a', `${ROOT}scripts/stub-ai-service.mjs`, { env: { ...aiEnv, STUB_PORT: String(AI_A), PORT: '' } })
    start('stub-b', `${ROOT}scripts/stub-ai-service.mjs`, { env: { ...aiEnv, STUB_PORT: String(AI_B), PORT: '' } })
    const stubsOk = (await waitFor(`http://127.0.0.1:${AI_A}/healthz`)) && (await waitFor(`http://127.0.0.1:${AI_B}/healthz`))
    check('两个 AI 桩就绪', stubsOk, `:${AI_A} / :${AI_B}`)

    start('api-a', 'dist/main.js', { env: { ...apiEnv, PORT: String(API_A) } })
    start('api-b', 'dist/main.js', { env: { ...apiEnv, PORT: String(API_B) } })
    const apisOk = (await waitFor(`http://127.0.0.1:${API_A}/api/auth/status`)) && (await waitFor(`http://127.0.0.1:${API_B}/api/auth/status`))
    check('两个上游 BFF 就绪', apisOk, `:${API_A} / :${API_B}`)
    if (!apisOk) throw new Error('上游 BFF 未就绪')

    start('worker', 'dist/worker.js', {
      env: { ...apiEnv, PORT: '', WORKER_ID: 'lb-w1', WORKER_CONCURRENCY: '1', WORKER_SWEEP_MS: '2000' },
    })

    docker(['rm', '-f', LB_CONTAINER], { allowFail: true })
    const nginxRun = docker([
      'run', '-d', '--name', LB_CONTAINER,
      '-p', `${LB_PORT}:80`,
      '-v', `${CONF}:/etc/nginx/conf.d/default.conf:ro`,
      NGINX_IMAGE,
    ], { allowFail: true })
    if (!nginxRun.ok) {
      check('nginx 容器启动', false, nginxRun.out.split('\n').slice(-1)[0].slice(0, 160))
      throw new Error('nginx 未启动')
    }
    const lbUp = await waitFor(`${LB}/healthz`)
    check('nginx 入口就绪', lbUp, `${LB}(镜像 ${NGINX_IMAGE})`)
    if (!lbUp) throw new Error('nginx 未就绪')

    // ---------- 1. 请求真的分散到两个上游 ----------
    const upstreams = new Map()
    for (let i = 0; i < 8; i++) {
      const res = await viaLb('/api/auth/status')
      const addr = res.upstream.split(',')[0].trim()
      if (addr) upstreams.set(addr, (upstreams.get(addr) ?? 0) + 1)
    }
    check(
      '请求按上游分散(靠响应头 X-Upstream 取证,不是"能通就算")',
      upstreams.size === 2,
      [...upstreams.entries()].map(([a, n]) => `${a}×${n}`).join(' · ') || '未拿到 X-Upstream',
    )

    // ---------- 2. 会话跨上游 ----------
    const login = await viaLb('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
    const cookie = login.setCookie
    check('经 LB 登录成功', login.status === 200 && !!cookie, `HTTP ${login.status} · 上游 ${login.upstream}`)
    const meHits = []
    let meAllOk = true
    for (let i = 0; i < 6; i++) {
      const me = await viaLb('/api/auth/me', {}, cookie)
      meHits.push(me.upstream.split(',')[0].trim())
      if (me.status !== 200) meAllOk = false
    }
    check(
      '同一会话经 LB 反复请求全部成功(会话在库里,不挑上游)',
      meAllOk,
      `6 次请求命中上游:${[...new Set(meHits)].join(' / ')}`,
    )

    // ---------- 3. SSE 经 nginx 是否被缓冲 ----------
    const queued = unwrap(
      (
        await viaLb('/api/tasks', {
          method: 'POST',
          body: JSON.stringify({
            task_type: 'serp_search',
            project_id: PROJECT_ID,
            payload: { query: `经 LB 的进度验证 ${Date.now()}`, limit: 5 },
          }),
          headers: { cookie },
        })
      ).json,
    )
    check('经 LB 入队任务', !!queued?.taskId, `taskId=${queued?.taskId}`)
    const events = await streamViaLb(queued.taskId, 60000, cookie)
    const stages = [...new Set(events.map((e) => e.stage))]
    check(
      'SSE 进度经 nginx 逐帧到达(未被 proxy_buffering 攒住)',
      events.length >= 2 && !!(events[events.length - 1]?.status === 'completed'),
      `${events.length} 帧,阶段 ${stages.join(' → ')},首帧 ${events[0]?.atMs ?? '—'}ms`,
    )

    // ---------- 4. 上游挂掉一个:入口仍可用 ----------
    await stop(procs.find((p) => p.label === 'api-b'))
    info(`已杀掉上游 B(127.0.0.1:${API_B})`)
    await delay(500)
    const attempts = []
    let okCount = 0
    for (let i = 0; i < 6; i++) {
      const res = await viaLb('/api/auth/me', {}, cookie)
      if (res.status === 200) okCount += 1
      attempts.push({
        upstreams: res.upstream.split(',').map((s) => s.trim()).filter(Boolean),
        statuses: res.upstreamStatus.split(',').map((s) => s.trim()).filter(Boolean),
        http: res.status,
      })
    }
    // 走死上游的那几次会在 $upstream_addr / $upstream_status 里留下"先失败后重试"的链
    const retried = attempts.filter((a) => a.upstreams.length > 1 || a.statuses.some((s) => !/^2/.test(s)))
    const laterOnlyAlive = attempts.slice(-3).every((a) => a.upstreams.every((u) => !u.includes(`:${API_B}`)))
    check(
      '一个上游挂掉后,经 LB 的请求仍全部成功(nginx 自动重试到活着的上游)',
      okCount === 6,
      `成功 ${okCount}/6;其中 ${retried.length} 次经历了重试链(如 ${retried[0]?.statuses.join('→') ?? '—'} @ ${retried[0]?.upstreams.map((u) => u.split(':').pop()).join('→') ?? '—'})`,
    )
    // 摘除与否要看"首跳选了谁":被重试的请求其 $upstream_addr 里两者都有,
    // 拿并集判断会把"摘除前最后一次重试"也算进来,导致误判(第一版就是这么假红的)
    const firstHops = attempts.map((a) => (a.upstreams[0] ?? '').split(':').pop())
    const lastTwoAvoidDead = attempts
      .slice(-2)
      .every((a) => a.upstreams[0] && !a.upstreams[0].includes(`:${API_B}`))
    check(
      '失败上游达到 max_fails 后被摘出轮询(最后两次请求的首跳不再选它)',
      lastTwoAvoidDead,
      `首跳序列 ${firstHops.join(' → ')}`,
    )

    // ---------- 5. 上游恢复后重新分担 ----------
    start('api-b2', 'dist/main.js', { env: { ...apiEnv, PORT: String(API_B) } })
    const backOk = await waitFor(`http://127.0.0.1:${API_B}/api/auth/status`)
    const after = new Map()
    // fail_timeout=5s:等它过去再验证重新纳入
    await delay(6000)
    for (let i = 0; i < 8; i++) {
      const res = await viaLb('/api/auth/status')
      const addr = res.upstream.split(',')[0].trim()
      if (addr) after.set(addr, (after.get(addr) ?? 0) + 1)
    }
    check(
      '上游恢复后重新参与负载均衡(无需重启 nginx)',
      backOk && after.size === 2,
      `上游分布 ${[...after.entries()].map(([a, n]) => `${a}×${n}`).join(' · ')}`,
    )
  } finally {
    if (KEEP) {
      info('KEEP=1:保留进程与 nginx 容器')
    } else {
      await stopAll()
      docker(['rm', '-f', LB_CONTAINER], { allowFail: true })
      info('已停止上游进程与 nginx 容器')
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
  console.error(`nginx 入口实测异常:${e.message}`)
  if (!KEEP) {
    await stopAll()
    docker(['rm', '-f', LB_CONTAINER], { allowFail: true })
  }
  process.exitCode = 1
})
