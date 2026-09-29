/**
 * 拉起/自检本地 WordPress 联调环境(供 scripts/verify-wordpress-live.mjs 与 CI 使用)。
 *
 * 把摸索出来的四个坑一次性编码进来,使用者不必再踩:
 *   1) 镜像源在 Docker 守护进程里解析不了 → 默认用能解析的镜像源(可用 WP_IMAGE 覆盖);
 *   2) 官方镜像不读 WP_ENVIRONMENT_TYPE → 在容器内改 wp-config(infra/wp/enable-app-passwords.sh);
 *   3) 站点没装 → 走 /wp-admin/install.php 网页安装(不依赖 wp-cli);
 *   4) 应用密码 → 用 wp-cli 容器创建(必须带 WORDPRESS_DB_* 环境变量,否则连不上库),
 *      并缓存到 .tmp-wp/app-password.txt 复用。
 *
 * 用法:
 *   node scripts/wp-test-env.mjs           # 起环境并准备好可发布的站点
 *   node scripts/wp-test-env.mjs --status  # 只报告状态
 *   node scripts/wp-test-env.mjs --down    # 停掉并删除容器(保留数据卷)
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const COMPOSE_FILE = 'docker-compose.wp.yml'
const WP_PORT = Number(process.env.WP_PORT || 8081)
const WP_BASE = (process.env.WP_BASE || `http://localhost:${WP_PORT}`).replace(/\/+$/, '')
const WP_USER = process.env.WP_USER || 'seogeo'
const WP_PASSWORD = process.env.WP_PASSWORD || 'SeoGeo-Wp-2026'
const WP_EMAIL = process.env.WP_EMAIL || 'seogeo@example.com'
const CACHE_DIR = fileURLToPath(new URL('../.tmp-wp/', import.meta.url))
const CACHE_FILE = `${CACHE_DIR}app-password.txt`

const args = process.argv.slice(2)
const STATUS_ONLY = args.includes('--status')
const DOWN = args.includes('--down')

function run(cmd, cmdArgs, { input, allowFail = false } = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    input,
    // 走 shell 只是为了让 Windows 上的 docker.cmd 能被找到;参数本身不含空格路径
    shell: process.platform === 'win32',
  })
  const out = `${res.stdout ?? ''}${res.stderr ?? ''}`
  if (res.status !== 0 && !allowFail) {
    throw new Error(`${cmd} ${cmdArgs.join(' ')} 失败(${res.status}):${out.trim().slice(0, 300)}`)
  }
  return { ok: res.status === 0, out }
}

function dockerAvailable() {
  const res = run('docker', ['version', '--format', '{{.Server.Version}}'], { allowFail: true })
  return { ok: res.ok, detail: res.out.trim().split('\n')[0] || 'docker 不可用' }
}

function composeUp() {
  run('docker', ['compose', '-f', COMPOSE_FILE, 'up', '-d'], { allowFail: true })
  // 本机实测:docker run -d / compose up 有时会把容器留在 Created 状态,需要显式 start
  run('docker', ['start', 'seogeo-wp-db'], { allowFail: true })
  run('docker', ['start', 'seogeo-wp'], { allowFail: true })
}

async function waitHttp(url, { timeoutMs = 120000, expectJson = false } = {}) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) })
      if (res.status === 200) {
        if (!expectJson) return true
        const ct = res.headers.get('content-type') ?? ''
        if (ct.includes('application/json')) return true
      }
    } catch {
      /* 还没起来 */
    }
    await delay(2000)
  }
  return false
}

/** 站点是否已安装(未安装时首页会给出 install.php 或直接跳到安装页) */
async function isInstalled() {
  const res = await fetch(`${WP_BASE}/`, { redirect: 'manual', signal: AbortSignal.timeout(10000) })
  const location = res.headers.get('location') ?? ''
  if (location.includes('install.php')) return false
  const text = await res.text()
  return !text.includes('install.php') && !/wp-install/i.test(location)
}

async function installSite() {
  const body = new URLSearchParams({
    weblog_title: 'SeoGeo 联调站点',
    user_name: WP_USER,
    admin_password: WP_PASSWORD,
    admin_password2: WP_PASSWORD,
    admin_email: WP_EMAIL,
    blog_public: '0',
    Submit: 'Install WordPress',
    language: '',
  })
  const res = await fetch(`${WP_BASE}/wp-admin/install.php?step=2`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(60000),
  })
  const text = await res.text()
  return res.status < 400 && /Success|Log In|登录|已成功/i.test(text)
}

function enableAppPasswords() {
  const scriptPath = `${ROOT}infra/wp/enable-app-passwords.sh`
  const script = readFileSync(scriptPath, 'utf8').replace(/\r\n/g, '\n')
  const res = run('docker', ['exec', '-i', 'seogeo-wp', 'sh', '-s'], { input: script, allowFail: true })
  return { ok: res.ok && /patched|already-set/.test(res.out), detail: res.out.trim().split('\n').slice(0, 3).join(' | ') }
}

/**
 * 跑一次性 wp-cli 容器。
 *
 * 用 `--network container:seogeo-wp`(共享 WP 容器的网络命名空间)而不是按名字加入
 * 网络:compose 的网络名随项目名变化(默认取目录名,实测是 agent-seo-geo_default),
 * 按名字传既容易写错,也遇到过 "network template not found" 这类报错。
 */
function wpCli(cmdArgs) {
  return run(
    'docker',
    [
      'run', '--rm',
      '--network', 'container:seogeo-wp',
      '--volumes-from', 'seogeo-wp',
      '-u', '33',
      '-e', 'WORDPRESS_DB_HOST=seogeo-wp-db:3306',
      '-e', 'WORDPRESS_DB_USER=wp',
      '-e', 'WORDPRESS_DB_PASSWORD=wppass',
      '-e', 'WORDPRESS_DB_NAME=wordpress',
      process.env.WP_CLI_IMAGE || 'docker.m.daocloud.io/library/wordpress:cli',
      'wp', ...cmdArgs, '--path=/var/www/html',
    ],
    { allowFail: true },
  )
}

async function ensureApplicationPassword() {
  mkdirSync(CACHE_DIR, { recursive: true })
  const restBase = `${WP_BASE}/?rest_route=`
  const probe = async (pwd) => {
    if (!pwd) return false
    const basic = `Basic ${Buffer.from(`${WP_USER}:${pwd}`).toString('base64')}`
    try {
      const res = await fetch(`${restBase}/wp/v2/users/me&context=edit`, {
        headers: { Authorization: basic },
        signal: AbortSignal.timeout(15000),
      })
      return res.status === 200
    } catch {
      return false
    }
  }

  if (existsSync(CACHE_FILE)) {
    const saved = readFileSync(CACHE_FILE, 'utf8').trim()
    if (await probe(saved)) return { password: saved, reused: true }
  }

  const created = wpCli(['user', 'application-password', 'create', WP_USER, 'seogeo-agent', '--porcelain'])
  const pwd = created.out
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[A-Za-z0-9 ]{12,}$/.test(l) && !l.includes(' '))
    .pop()
  if (!pwd || !(await probe(pwd))) {
    return { password: null, reused: false, reason: created.out.trim().slice(0, 200) || '未创建成功' }
  }
  writeFileSync(CACHE_FILE, pwd, 'utf8')
  return { password: pwd, reused: false }
}

async function main() {
  const docker = dockerAvailable()
  console.log(`Docker:${docker.ok ? `可用(${docker.detail})` : `不可用(${docker.detail})`}`)
  if (!docker.ok) {
    console.log('请先启动 Docker Desktop;WordPress 联调环境依赖容器。')
    process.exitCode = 1
    return
  }

  if (DOWN) {
    run('docker', ['compose', '-f', COMPOSE_FILE, 'down'], { allowFail: true })
    console.log('已停止 WordPress 联调环境(数据卷保留)')
    return
  }

  // 同名的历史容器(早期用 docker run 手工建的)会挡住 compose:带 compose 标签说明是
  // 本 compose 管的,否则先删掉再让本脚本接管(只影响测试用的同名容器)。
  const existing = run('docker', ['ps', '-a', '--format', '{{.Names}}'], { allowFail: true }).out
  if (/^seogeo-wp$/m.test(existing) || /^seogeo-wp-db$/m.test(existing)) {
    const labels = run('docker', ['inspect', '-f', '{{.Config.Labels}}', 'seogeo-wp'], { allowFail: true }).out
    if (!labels.includes('com.docker.compose')) {
      console.log('发现非 compose 创建的同名容器(历史遗留),先删除以便本脚本接管')
      run('docker', ['rm', '-f', 'seogeo-wp', 'seogeo-wp-db'], { allowFail: true })
    }
  }

  const compose = run('docker', ['compose', '-f', COMPOSE_FILE, 'up', '-d'], { allowFail: true })
  if (!compose.ok && /already in use|Conflict/i.test(compose.out)) {
    // 同名容器占位时 compose 会失败:把它说清楚,否则使用者只会看到站点起来了却不知道为什么卷没生效
    console.log('compose 启动失败(容器名被占用):请先 docker rm -f seogeo-wp seogeo-wp-db 再重试')
    process.exitCode = 1
    return
  }
  composeUp()
  const siteUp = await waitHttp(`${WP_BASE}/?rest_route=/`)
  console.log(`站点:${siteUp ? 'HTTP 可用' : '未能启动'}`)
  if (!siteUp) {
    console.log('提示:容器日志可用 docker logs seogeo-wp 查看;首次启动需要等 MySQL 初始化。')
    process.exitCode = 1
    return
  }

  if (!(await isInstalled())) {
    const installed = await installSite()
    console.log(`安装站点:${installed ? '完成' : '失败'}`)
    if (!installed) {
      process.exitCode = 1
      return
    }
  } else {
    console.log('安装站点:已安装')
  }

  const patched = enableAppPasswords()
  console.log(`启用应用密码(HTTP 开发站点必需):${patched.ok ? '完成' : '失败'} · ${patched.detail}`)

  const cred = await ensureApplicationPassword()
  if (!cred.password) {
    console.log(`应用密码:创建失败 · ${cred.reason}`)
    process.exitCode = 1
    return
  }
  console.log(`应用密码:${cred.reused ? '复用缓存' : '新建'} · ${cred.password.slice(0, 4)}••••••••`)

  if (STATUS_ONLY) return
  console.log(
    `\n环境就绪:\n  WP_BASE=${WP_BASE}\n  WP_USER=${WP_USER}\n  WP_IMAGE=${process.env.WP_IMAGE || 'docker.m.daocloud.io/library/wordpress:6.6-php8.2-apache'}\n` +
      `  下一步:node scripts/verify-wordpress-live.mjs(或 node scripts/ci-local.mjs --wp)`,
  )
}

main().catch((e) => {
  console.error(`WordPress 环境准备失败:${e.message}`)
  process.exitCode = 1
})
