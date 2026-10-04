/**
 * CI 等价的本地流水线(没有 GPU / 没有 Ollama 也能跑完整套校验)。
 *
 * 为什么要这个东西:仓库此前零自动化测试,校验全靠人肉敲命令 —— 一旦换了机器或者
 * 隔几天再回来,就没人能确定"上次那套东西还是好的"。这里把校验固化成一条命令,
 * GitHub Actions 的 workflow 只是调同一脚本,两边行为一致,不会出现"CI 里跑的和
 * 本地跑的不是一回事"。
 *
 * 依赖:PostgreSQL(已建表)+ Redis;AI 服务用桩顶替(scripts/stub-ai-service.mjs),
 * 因此不需要模型与 GPU。浏览器校验需要本机 Chrome,用 --ui 打开。
 *
 * 用法:
 *   node scripts/ci-local.mjs                 # 静态检查 + API 端到端 + 队列实测
 *   node scripts/ci-local.mjs --batch=25      # 队列实测用小批量(CI 更快)
 *   node scripts/ci-local.mjs --ui            # 额外跑浏览器点击校验
 *   node scripts/ci-local.mjs --skip-build    # 跳过构建(已经构建过)
 *   node scripts/ci-local.mjs --only=review   # 只跑匹配的端到端校验(跳过队列实测/多实例/可选项)
 */
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { mkdirSync, openSync, closeSync, existsSync, readFileSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const require = createRequire(import.meta.url)
const ROOT = fileURLToPath(new URL('../', import.meta.url))
const LOG_DIR = fileURLToPath(new URL('../.tmp-ci-logs/', import.meta.url))

/**
 * 本地跑的时候连接串都在 .env 里(CI 里由 workflow 直接注入环境变量)。
 * 只补空缺,不覆盖已有变量:CI/命令行显式导出的值优先级更高。
 */
function loadDotEnv() {
  const file = `${ROOT}.env`
  if (!existsSync(file)) return 0
  let loaded = 0
  for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq <= 0) continue
    const key = line.slice(0, eq).trim()
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue
    if (process.env[key] !== undefined) continue
    let value = line.slice(eq + 1).trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    process.env[key] = value
    loaded += 1
  }
  return loaded
}

const args = process.argv.slice(2)
const hasFlag = (name) => args.includes(`--${name}`)
const flagValue = (name, fallback) => {
  const hit = args.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.split('=')[1] : fallback
}

const BATCH = flagValue('batch', process.env.QUEUE_BATCH || '100')
const WITH_UI = hasFlag('ui')
const SKIP_BUILD = hasFlag('skip-build')
/**
 * 只跑名字里含该子串的端到端校验(排障与迭代用):
 *   node scripts/ci-local.mjs --skip-build --only=review
 * 队列实测 / 多实例 / 可选项不受它影响 —— 它只筛那批 verify-*.mjs。
 */
const ONLY = flagValue('only', '')
const API_PORT = Number(flagValue('api-port', process.env.PORT || 3000))
const STUB_PORT = Number(flagValue('stub-port', 8100))
const WEB_PORT = Number(flagValue('web-port', 5600))
const CDP_PORT = Number(flagValue('cdp-port', 9222))
const CHROME = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'

const steps = []
const children = []

function step(name, ok, detail = '') {
  steps.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}

function info(msg) {
  console.log(`      ${msg}`)
}

function run(cmd, cmdArgs, { cwd = ROOT, env = {}, label, allowFail = false, shell = false } = {}) {
  const started = Date.now()
  const res = spawnSync(cmd, cmdArgs, {
    cwd,
    env: { ...process.env, ...env },
    stdio: 'inherit',
    // 只有 npm/npx 这类 .cmd 包装器才需要 shell;走 shell 时绝对路径里的空格会把命令拆坏
    // (node.exe 在 "C:\Program Files\..." 下,一旦被拆就变成 'C:\Program' is not recognized)
    shell,
  })
  const ms = Date.now() - started
  const ok = res.status === 0
  if (label) step(label, ok || allowFail, `${ok ? '通过' : `退出码 ${res.status}`} · ${(ms / 1000).toFixed(1)}s`)
  return ok
}

function startProcess(label, cmd, cmdArgs, { cwd = ROOT, env = {}, shell = false } = {}) {
  mkdirSync(LOG_DIR, { recursive: true })
  const logPath = `${LOG_DIR}${label}-${Date.now()}.log`
  const fd = openSync(logPath, 'a')
  const child = spawn(cmd, cmdArgs, {
    cwd,
    env: { ...process.env, ...env },
    // 输出落盘而不是走管道:受限环境下 spawn 管道可能被拦,日志落盘也更好排查
    stdio: ['ignore', fd, fd],
    // 只有 npm 这类 .cmd 包装器才需要 shell;走 shell 时绝对路径里的空格会把命令拆坏
    shell,
  })
  child.on('error', (e) => console.error(`${label} 启动失败: ${e.message}`))
  child.on('exit', () => {
    try {
      closeSync(fd)
    } catch {
      /* 已关闭 */
    }
  })
  children.push({ label, child, logPath })
  return child
}

async function stopAll() {
  for (const c of children) {
    if (c.child.exitCode === null) {
      try {
        c.child.kill('SIGTERM')
      } catch {
        /* 可能已退出 */
      }
    }
  }
  await delay(1500)
  for (const c of children) {
    if (c.child.exitCode === null) {
      try {
        c.child.kill('SIGKILL')
      } catch {
        /* 忽略 */
      }
    }
  }
  children.length = 0
}

async function stopProcess(label) {
  const idx = children.findIndex((c) => c.label === label)
  if (idx < 0) return false
  const c = children[idx]
  if (c.child.exitCode === null) {
    c.child.kill('SIGTERM')
    const deadline = Date.now() + 10000
    while (c.child.exitCode === null && Date.now() < deadline) await delay(200)
    if (c.child.exitCode === null) c.child.kill('SIGKILL')
  }
  children.splice(idx, 1)
  return true
}

async function waitForHttp(url, { timeoutMs = 60000, expect = 200 } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url)
      if (res.status === expect) return true
    } catch {
      /* 还没起来 */
    }
    await delay(500)
  }
  return false
}

/** 等某个子进程的日志里出现关键字(用于探活"不经 HTTP 的进程",例如 worker) */
async function waitForLog(label, pattern, timeoutMs = 30000) {
  const entry = children.find((c) => c.label === label)
  if (!entry) return false
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      if (pattern.test(readFileSync(entry.logPath, 'utf8'))) return true
    } catch {
      /* 日志还没落盘 */
    }
    if (entry.child.exitCode !== null) return false
    await delay(300)
  }
  return false
}

async function preflight() {
  const databaseUrl = process.env.DATABASE_URL
  if (!databaseUrl) {
    step('前置检查:DATABASE_URL 已配置', false, '缺少 DATABASE_URL,请参考 .env.example')
    return false
  }
  try {
    const { Client } = require('../nestjs-api/node_modules/pg')
    const client = new Client({ connectionString: databaseUrl })
    await client.connect()
    const cols = await client.query(
      `SELECT column_name FROM information_schema.columns
        WHERE table_name = 'articles' AND column_name IN ('ai_generated','ai_disclosure','confidence_reasons','confidence_adjusted_at')`,
    )
    const names = cols.rows.map((r) => r.column_name)
    const redis = require('../nestjs-api/node_modules/ioredis')
    const r = new redis(process.env.REDIS_URL || 'redis://localhost:6379', { maxRetriesPerRequest: 1 })
    await r.ping()
    await r.quit()
    await client.end()
    step('前置检查:PostgreSQL 可连且表结构已迁移', names.length === 4, `已就位字段 ${names.length}/4`)
    step('前置检查:Redis 可连', true)
    return names.length === 4
  } catch (e) {
    step('前置检查:PostgreSQL / Redis 可连', false, e instanceof Error ? e.message : String(e))
    return false
  }
}

async function main() {
  const loaded = loadDotEnv()
  console.log(`CI 等价流水线:批次 ${BATCH}${WITH_UI ? ' + 浏览器校验' : ''}${loaded ? `(已从 .env 补入 ${loaded} 个变量)` : ''}\n`)

  if (!(await preflight())) {
    console.log('\n前置检查未通过,后续步骤无法执行')
    process.exitCode = 1
    return
  }

  // ---------- 1. 静态检查与构建 ----------
  if (!SKIP_BUILD) {
    run('npx', ['tsc', '--noEmit'], { cwd: `${ROOT}nestjs-api`, label: 'nestjs-api 类型检查(tsc --noEmit)', shell: true })
    run('npm', ['run', 'build'], { cwd: `${ROOT}nestjs-api`, label: 'nestjs-api 构建(nest build)', shell: true })
    run('npx', ['tsc', '-b'], { cwd: `${ROOT}frontend`, label: 'frontend 类型检查(tsc -b)', shell: true })
    run('npm', ['run', 'build'], { cwd: `${ROOT}frontend`, label: 'frontend 生产构建(tsc -b + vite build)', shell: true })
  } else {
    info('--skip-build:跳过构建')
  }

  // ---------- 2. 起桩 AI 服务 + API + worker ----------
  const stubEnv = {
    STUB_PORT: String(STUB_PORT),
    INTERNAL_API_TOKEN: process.env.INTERNAL_API_TOKEN || 'dev-internal-token',
    STUB_RAG_HITS: process.env.STUB_RAG_HITS || '0',
  }
  startProcess('stub-ai', process.execPath, ['scripts/stub-ai-service.mjs'], { env: stubEnv })
  const stubOk = await waitForHttp(`http://127.0.0.1:${STUB_PORT}/healthz`)
  step('桩 AI 服务启动(替代 Ollama,无 GPU 依赖)', stubOk, `http://127.0.0.1:${STUB_PORT}/healthz`)
  if (!stubOk) throw new Error('桩 AI 服务未就绪')

  const apiEnv = {
    PORT: String(API_PORT),
    AI_SERVICE_URL: `http://127.0.0.1:${STUB_PORT}`,
    AUTH_DEV_BYPASS: 'false',
    PUBLIC_BASE_URL: `http://localhost:${API_PORT}`,
    // 媒体导入校验的图片来源在本机(校验脚本自己起的图片服务器),所以只放开
    // 127.0.0.1 —— 别写 true:那会把整条 SSRF 防线关掉,169.254.169.254 之类
    // 的负例就没法在端到端里验了(verify-wordpress-live 第 9 节就验这个)。
    CRAWL_ALLOW_PRIVATE_HOSTS: '127.0.0.1',
    // 把单图上限压到 256KB,校验脚本才能用一张几百 KB 的图验证"超限被拒"
    // (默认 8MB,为跑一条用例传 8MB 太浪费)
    CMS_MEDIA_MAX_BYTES: '262144',
  }
  startProcess('api', process.execPath, ['dist/main.js'], { cwd: `${ROOT}nestjs-api`, env: apiEnv })
  const apiOk = await waitForHttp(`http://127.0.0.1:${API_PORT}/api/auth/status`)
  step('BFF 启动', apiOk, `http://127.0.0.1:${API_PORT}/api`)
  if (!apiOk) throw new Error('BFF 未就绪')

  // 长任务校验需要有人消费队列;队列实测则要求"入队时没有任何 worker"以便观测积压,
  // 所以这个 worker 在跑队列实测之前会被显式停掉(见下面 stopProcess)
  const workerEnv = { ...apiEnv, WORKER_ID: 'ci-w1', WORKER_CONCURRENCY: '1', WORKER_SWEEP_MS: '2000' }
  startProcess('worker', process.execPath, ['dist/worker.js'], { cwd: `${ROOT}nestjs-api`, env: workerEnv })
  // 不能拿 /api/tasks/stats 探活:它需要登录态,匿名请求只会得到 401。
  // 直接看 worker 自己的启动日志更可靠(它不经 HTTP,只往文件里写)。
  const workerUp = await waitForLog('worker', /WorkerService\]/, 45000)
  step('worker 启动(异步长任务的消费者)', workerUp, 'WORKER_ID=ci-w1')

  const scriptEnv = {
    API_BASE: `http://127.0.0.1:${API_PORT}`,
    QUEUE_BATCH: String(BATCH),
    // worker 子进程是校验脚本再拉起的,必须把桩地址一并传下去,否则它会去找真 ai-service
    AI_SERVICE_URL: `http://127.0.0.1:${STUB_PORT}`,
    INTERNAL_API_TOKEN: process.env.INTERNAL_API_TOKEN || 'dev-internal-token',
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
    CHROME_PATH: CHROME,
  }
  const scripts = [
    // KEEP=1:这一步的产物是后面两步的**前置数据**,不能清理。
    //   - verify-async-longtasks 明确要求文章库里先有一篇正文(空库会直接抛错);
    //   - ui-check-ai-marking 明确要求库里有一篇低可信度文章与一篇已披露的已发布文章
    //     (见该脚本头部说明)。
    // 之前这里没传 KEEP,verify-ai-marking 跑完就把自己的文章删干净,后面两步只能靠
    // "上一轮手工跑剩下来的数据"才通过 —— 干净环境(CI 的全新库)必然红。
    {
      file: 'scripts/verify-ai-marking.mjs',
      name: '内容可信度与 AI 合规标记校验',
      env: { KEEP: '1' },
    },
    { file: 'scripts/verify-async-longtasks.mjs', name: '异步长任务校验(入队→进度→产物)' },
    // A 组收口:异步覆盖面(白名单 ⇄ handler 一致性 + 业务入口 async)
    { file: 'scripts/verify-async-coverage.mjs', name: '异步覆盖面校验(白名单一致性 / 业务入口 async / 产物可回读)' },
    // 人工审核门:大纲落库 → 门挡住 → 确认/驳回/回退/重做 + 留痕 + 任务联动
    { file: 'scripts/verify-review-gate.mjs', name: '人工审核门校验(大纲门 / 状态机 / 留痕 / 任务收尾)' },
    // 密钥安全:fail-closed、密文落库、不回传、跨语言解密、存量迁移
    { file: 'scripts/verify-secrets.mjs', name: '密钥安全校验(加密落库 / 不回传 / 跨语言 / 存量迁移)' },
  ]
  for (const s of scripts) {
    if (ONLY && !s.file.includes(ONLY) && !s.name.includes(ONLY)) continue
    run(process.execPath, [s.file], { env: { ...scriptEnv, ...(s.env ?? {}) }, label: s.name })
  }

  // 队列实测要求独占队列:先停掉常驻 worker,由它自己按场景拉起/杀掉 worker
  // (--only 迭代时不跑:它要独占队列且耗时长,排障时只关心被筛出来的那几项)
  if (!ONLY) {
    await stopProcess('worker')
    await delay(1000)
    run(process.execPath, ['scripts/verify-queue-concurrency.mjs'], {
      env: scriptEnv,
      label: `队列并发实测(${BATCH} 个任务)`,
    })

    // ---------- 3.4 多实例与故障转移(PRD 11 可扩容) ----------
    // 它自己拉起两个 API + 两个 AI 桩(端口 3010/3011、8120/8130,刻意避开本流程的 3000/8100)
    run(process.execPath, ['scripts/verify-multi-instance.mjs'], {
      env: { ...scriptEnv, INTERNAL_API_TOKEN: scriptEnv.INTERNAL_API_TOKEN },
      label: '多实例与故障转移校验',
    })
  }

  // ---------- 3.5 可选的真实 SERP 校验 ----------
  // 刻意不放进默认流程:它依赖外部搜索引擎(经自建 SearXNG 出网),
  // 外网抖动会让流水线变红,而那种红跟本仓库的改动无关。
  if (hasFlag('serp')) {
    const searxngBase = (process.env.SEARXNG_BASE_URL || 'http://localhost:8888').replace(/\/+$/, '')
    const searxOk = await waitForHttp(`${searxngBase}/search?q=ping&format=json`, { timeoutMs: 10000 }).catch(() => false)
    if (!searxOk) {
      step('真实 SERP 链路校验', false, `SearXNG 不可达(${searxngBase}):先 docker compose up -d searxng,再带 --serp 跑`)
    } else {
      run(process.execPath, ['scripts/verify-serp-live.mjs'], {
        env: { ...scriptEnv, SEARXNG_BASE_URL: searxngBase },
        label: '真实 SERP 链路校验(SearXNG → ai-service → BFF → 关键词来源)',
      })
    }
  }

  // ---------- 3.6 可选的真实 WordPress 联调 ----------
  // 同样不进默认流程:它要 Docker、要拉镜像(走外网),拿它卡整条流水线不划算。
  // 环境由 scripts/wp-test-env.mjs 负责拉起与自检(含"HTTP 站点上应用密码被禁用"这类坑)。
  if (hasFlag('wp')) {
    const dockerOk = run('docker', ['version', '--format', '{{.Server.Version}}'], {
      label: 'Docker 可用性(WordPress 联调前置)',
      allowFail: true,
    })
    if (!dockerOk) {
      step('真实 WordPress 联调', false, 'Docker 不可用:请启动 Docker Desktop,或去掉 --wp')
    } else {
      const envReady = run(process.execPath, ['scripts/wp-test-env.mjs'], {
        env: scriptEnv,
        label: 'WordPress 联调环境(compose + 安装 + 应用密码)',
      })
      if (!envReady) {
        step('真实 WordPress 联调', false, '环境未就绪,跳过发布校验')
      } else {
        run(process.execPath, ['scripts/verify-wordpress-live.mjs'], {
          env: scriptEnv,
          label: '真实 WordPress 发布校验(测试连接 → 发布 → 回读远端文章)',
        })
      }
    }
  }

  // ---------- 3.7 可选的 nginx 入口扩容实测 ----------
  // 要 Docker(跑 nginx 容器)、要能拉 nginx 镜像,所以同样不进默认流程。
  if (hasFlag('lb')) {
    const dockerOk = run('docker', ['version', '--format', '{{.Server.Version}}'], {
      label: 'Docker 可用性(nginx 入口实测前置)',
      allowFail: true,
    })
    if (!dockerOk) {
      step('nginx 入口扩容实测', false, 'Docker 不可用:请启动 Docker Desktop,或去掉 --lb')
    } else {
      run(process.execPath, ['scripts/verify-nginx-lb.mjs'], {
        env: scriptEnv,
        label: 'nginx 入口扩容实测(上游轮询 / 会话跨上游 / SSE 不被缓冲 / 上游故障)',
      })
    }
  }

  // ---------- 3.8 可选的抓取合规校验 ----------
  // 它自己拉起真实 ai-service(8140)与 BFF(3020)以及三个 mock 站点,不依赖本流程的桩;
  // 但 RAG 入库那几条断言要真实嵌入模型,所以需要本机 Ollama,不进默认流程。
  if (hasFlag('crawl')) {
    run(process.execPath, ['scripts/verify-crawl-policy.mjs'], {
      env: scriptEnv,
      label: '抓取合规校验(robots 拒绝/放行/缓存、按源限速、UA、两侧规则一致)',
    })
  }

  // ---------- 4. 可选的浏览器校验 ----------
  if (WITH_UI) {
    if (!existsSync(CHROME)) {
      step('浏览器校验', false, `找不到 Chrome(${CHROME}),可用 CHROME_PATH 指定`)
    } else {
      // 队列实测前把常驻 worker 停了(它要独占队列),而浏览器校验里
      // ui-check-async 点的是「交给后台对比」——没有 worker 消费,任务会一直停在 queued,
      // 脚本只能等到超时。这里把 worker 起回来,让浏览器校验跑在"有人在消费"的真实状态下。
      const uiWorkerEnv = { ...apiEnv, WORKER_ID: 'ci-ui-w1', WORKER_CONCURRENCY: '1', WORKER_SWEEP_MS: '2000' }
      startProcess('ui-worker', process.execPath, ['dist/worker.js'], { cwd: `${ROOT}nestjs-api`, env: uiWorkerEnv })
      const uiWorkerUp = await waitForLog('ui-worker', /WorkerService\]/, 45000)
      step('浏览器校验前重新拉起 worker(异步按钮需要有人消费队列)', uiWorkerUp, 'WORKER_ID=ci-ui-w1')

      // 桩的模拟耗时在队列实测里被压到 120ms(那是为了让并发场景有窗口)。
      // 但浏览器校验要验的是「进度面板会不会随阶段推进」——任务在面板轮询之前就跑完,
      // 面板只会看到终态 done,断言必然失败。这里把节奏调回接近真实推理的量级。
      try {
        await fetch(`http://127.0.0.1:${STUB_PORT}/__stub/config`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-internal-token': process.env.INTERNAL_API_TOKEN || 'dev-internal-token',
          },
          body: JSON.stringify({ latency_ms: 800 }),
        })
        step('把桩的推理耗时调到 800ms(让进度推进可被观察)', true, 'POST /__stub/config')
      } catch (e) {
        step('把桩的推理耗时调到 800ms(让进度推进可被观察)', false, e instanceof Error ? e.message : String(e))
      }

      startProcess('vite', 'npm', ['run', 'dev', '--', '--port', String(WEB_PORT)], { cwd: `${ROOT}frontend`, shell: true })
      const webOk = await waitForHttp(`http://localhost:${WEB_PORT}/`)
      step('前端 dev server 启动', webOk, `http://localhost:${WEB_PORT}`)
      const profile = fileURLToPath(new URL('../.tmp-ci-logs/chrome-profile/', import.meta.url))
      mkdirSync(profile, { recursive: true })
      startProcess('chrome', CHROME, [
        '--headless=new',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        `--remote-debugging-port=${CDP_PORT}`,
        `--user-data-dir=${profile}`,
        'about:blank',
      ])
      const cdpOk = await waitForHttp(`http://127.0.0.1:${CDP_PORT}/json/version`)
      step('无头 Chrome 就绪(CDP)', cdpOk, `ws://127.0.0.1:${CDP_PORT}`)
      if (webOk && cdpOk) {
        const uiEnv = { ...scriptEnv, UI_BASE: `http://localhost:${WEB_PORT}`, CDP_BASE: `http://127.0.0.1:${CDP_PORT}` }
        run(process.execPath, ['scripts/ui-check-ai-marking.mjs'], { env: uiEnv, label: '浏览器:文章库/设置/报告' })
        run(process.execPath, ['scripts/ui-check-async.mjs'], { env: uiEnv, label: '浏览器:后台执行长任务' })
        // 导航死链只有真点一遍才会露出来,静态检查抓不到
        run(process.execPath, ['scripts/ui-check-nav.mjs'], { env: uiEnv, label: '浏览器:逐个导航项无死链' })
      }
    }
  }

  await stopAll()

  const failed = steps.filter((s) => !s.ok)
  console.log(`\n流水线结果:${steps.length - failed.length}/${steps.length} 通过`)
  for (const f of failed) console.log(`  失败:${f.name}${f.detail ? ` · ${f.detail}` : ''}`)
  if (failed.length) process.exitCode = 1
}

main()
  .catch(async (e) => {
    step('流水线自身异常', false, e instanceof Error ? e.message : String(e))
    await stopAll()
    process.exitCode = 1
  })
  .finally(() => {
    // 子进程如果还活着会拖住退出
    void stopAll()
  })
