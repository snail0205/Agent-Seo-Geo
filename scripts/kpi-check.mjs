#!/usr/bin/env node
/**
 * PRD 2.2 成功指标一键核验。
 *
 *   node scripts/kpi-check.mjs                 # 打印六项指标与判定
 *   node scripts/kpi-check.mjs --days 7        # 只看最近 7 天
 *   node scripts/kpi-check.mjs --fail-on-miss  # 有未达标项时以非 0 退出(可用于 CI)
 *
 * 鉴权(二选一):
 *   --email x --password y   用账号登录拿会话 Cookie(生产/正式环境用这个)
 *   --token <X-Dev-Token>    开发期绕过令牌,仅在服务端 AUTH_DEV_BYPASS=true 时有效
 *
 * 前置:API 与 worker 已在运行(kpi 读的是 ai_tasks / articles / article_revisions 的真实数据)。
 */
const args = process.argv.slice(2)

function argValue(name, fallback = null) {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const base = argValue('--api', process.env.API_BASE || 'http://127.0.0.1:3000')
const email = argValue('--email', process.env.KPI_EMAIL)
const password = argValue('--password', process.env.KPI_PASSWORD)
const token = argValue('--token', process.env.DEV_AUTH_TOKEN || 'dev-frontend-token')
const projectId = argValue('--project')
const days = argValue('--days')
const failOnMiss = args.includes('--fail-on-miss')

/** 返回请求头:优先账号会话,否则退化为开发期绕过令牌 */
async function authHeaders() {
  if (!email || !password) return { 'x-dev-token': token }
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    throw new Error(`登录失败:${body.error?.message || res.status}`)
  }
  const raw = res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') || '']
  const cookie = raw.map((c) => c.split(';')[0]).filter(Boolean).join('; ')
  if (!cookie) throw new Error('登录成功但未拿到会话 Cookie')
  return { cookie }
}

const STATUS_TEXT = {
  pass: '通过',
  fail: '未通过',
  insufficient_data: '数据不足',
}

function fmt(metric) {
  if (metric.actual == null) return '—'
  if (metric.unit === 'percent') return `${metric.actual}%`
  return metric.actual < 1000 ? `${metric.actual}ms` : `${(metric.actual / 1000).toFixed(1)}s`
}

function pad(s, width) {
  // 中文字符按两格宽计算,否则表格会错位
  let w = 0
  for (const ch of String(s)) w += /[\u4e00-\u9fa5]/.test(ch) ? 2 : 1
  return String(s) + ' '.repeat(Math.max(0, width - w))
}

async function main() {
  const q = new URLSearchParams()
  if (projectId) q.set('project_id', projectId)
  if (days) q.set('days', days)
  const url = `${base}/api/reports/kpi?${q.toString()}`

  let res
  try {
    const headers = await authHeaders()
    res = await fetch(url, { headers })
  } catch (e) {
    console.error(`请求失败(${url}):${e.message}`)
    console.error('请确认 API / worker 已启动,且账号或 --token 有效。')
    process.exit(2)
  }
  const body = await res.json()
  if (!res.ok || body.status === 'error') {
    console.error(`接口返回错误:${body.error?.message || res.status}`)
    process.exit(2)
  }

  const kpi = body.data
  console.log(`PRD 2.2 成功指标 · 项目 ${kpi.project?.name ?? '-'} · 区间 ${kpi.days ? `最近 ${kpi.days} 天` : '全部'} · ${kpi.generatedAt}`)
  console.log('─'.repeat(96))
  console.log(pad('指标', 26) + pad('目标', 10) + pad('实测', 12) + pad('判定', 10) + '样本')
  console.log('─'.repeat(96))
  for (const m of kpi.metrics) {
    console.log(
      pad(m.name, 26) +
        pad(m.target, 10) +
        pad(fmt(m), 12) +
        pad(STATUS_TEXT[m.status] ?? m.status, 10) +
        String(m.samples),
    )
    console.log(`  ├ ${m.basis}`)
    if (m.details.tailNote) console.log(`  └ ⚠ ${m.details.tailNote}`)
    if (m.details.lengthNote) console.log(`  └ ⓘ ${m.details.lengthNote}`)
  }
  console.log('─'.repeat(96))
  console.log(
    `结论:${kpi.overall.verdict === 'pass' ? '全部达标' : kpi.overall.verdict === 'fail' ? '存在未达标项' : '样本不足'}` +
      ` · 通过 ${kpi.overall.pass}/${kpi.overall.total}` +
      (kpi.overall.insufficient ? ` · 数据不足 ${kpi.overall.insufficient}` : ''),
  )

  if (failOnMiss && (kpi.overall.fail > 0 || kpi.overall.insufficient > 0)) process.exit(1)
}

main()
