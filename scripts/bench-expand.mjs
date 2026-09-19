#!/usr/bin/env node
/**
 * 关键词扩展性能基准(PRD 2.2「关键词扩展耗时 <15s」的取数工具)。
 *
 *   node scripts/bench-expand.mjs                 # 默认 20 次,count=6
 *   node scripts/bench-expand.mjs --runs 30 --count 10
 *   node scripts/bench-expand.mjs --seed "running shoes"
 *
 * 为什么直连 ai-service 而不是走队列:
 * 走队列会往关键词表里写测试数据,污染用户内容;这里是纯压测工具,只读计时。
 * 端到端的真实耗时请看 /api/reports/kpi(它读 ai_tasks)。
 *
 * 输出会区分「模型加载」与「token 生成」——两者优化手段完全不同。
 */
const args = process.argv.slice(2)

function argValue(name, fallback) {
  const i = args.indexOf(name)
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback
}

const api = argValue('--api', process.env.AI_SERVICE_URL || 'http://127.0.0.1:8100')
const token = argValue('--token', process.env.INTERNAL_API_TOKEN || 'dev-internal-token')
const runs = Number(argValue('--runs', '20'))
const count = Number(argValue('--count', '6'))
const seedBase = argValue('--seed', 'benchmark seed')

function pct(values, p) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return sorted[Math.max(0, idx)]
}

function stat(values) {
  if (!values.length) return { n: 0, mean: null, p50: null, p95: null, min: null, max: null }
  return {
    n: values.length,
    mean: Math.round(values.reduce((a, b) => a + b, 0) / values.length),
    p50: pct(values, 50),
    p95: pct(values, 95),
    min: Math.min(...values),
    max: Math.max(...values),
  }
}

async function one(i) {
  const body = JSON.stringify({ seed: `${seedBase} ${i}`, count })
  const started = Date.now()
  const res = await fetch(`${api}/keywords/expand`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Internal-Token': token },
    body,
  })
  const wall = Date.now() - started
  const payload = await res.json()
  if (!res.ok || payload.status === 'error') {
    throw new Error(payload.error?.message || `HTTP ${res.status}`)
  }
  const d = payload.data
  return {
    wall,
    latency: d.latency_ms ?? null,
    timings: d.timings ?? null,
    keywords: d.count ?? 0,
    provider: d.provider,
    model: d.model,
  }
}

async function main() {
  console.log(`关键词扩展基准:${runs} 次 · count=${count} · ${api}`)
  console.log('─'.repeat(88))
  const results = []
  for (let i = 1; i <= runs; i++) {
    try {
      const r = await one(i)
      results.push(r)
      const t = r.timings || {}
      const first = i === 1 ? '(首次,可能含模型加载)' : ''
      console.log(
        `#${String(i).padStart(2)} 端到端 ${String(r.wall).padStart(6)}ms | ` +
          `模型 ${String(r.latency).padStart(6)}ms | ` +
          `加载 ${String(t.load_ms ?? '—').padStart(5)}ms | ` +
          `生成 ${String(t.eval_tokens ?? '—').padStart(4)}tok/${String(t.eval_ms ?? '—').padStart(6)}ms | ` +
          `关键词 ${r.keywords} ${first}`,
      )
    } catch (e) {
      console.log(`#${String(i).padStart(2)} 失败:${e.message}`)
    }
  }
  if (!results.length) {
    console.error('没有任何成功样本,请确认 ai-service 与 Ollama 已启动。')
    process.exit(2)
  }

  // 判定口径用端到端 wall:这才是 KPI 里 ai_tasks.duration_ms 量到的东西
  // (模型 latency_ms 只是其中一段,漏掉 SERP 检查、聚类与嵌入)
  const wall = results.map((r) => r.wall).filter((v) => v != null)
  const warm = results.slice(1).map((r) => r.wall).filter((v) => v != null)
  const lat = results.map((r) => r.latency).filter((v) => v != null)
  const loads = results.map((r) => r.timings?.load_ms).filter((v) => v != null)
  const evals = results.map((r) => r.timings?.eval_ms).filter((v) => v != null)
  const toks = results.map((r) => r.timings?.eval_tokens).filter((v) => v != null)

  const all = stat(wall)
  const w = stat(warm)
  console.log('─'.repeat(88))
  console.log(`端到端全部样本 (n=${all.n}):均值 ${all.mean}ms · 中位数 ${all.p50}ms · p95 ${all.p95}ms · 区间 ${all.min}~${all.max}ms`)
  if (w.n) console.log(`端到端去掉首次 (n=${w.n}):均值 ${w.mean}ms · 中位数 ${w.p50}ms · p95 ${w.p95}ms`)
  console.log(`模型调用 (n=${lat.length}):均值 ${stat(lat).mean}ms(其中加载均值 ${stat(loads).mean}ms、生成均值 ${stat(evals).mean}ms / ${stat(toks).mean} tokens)`)
  console.log(`模型:${results[0].provider}/${results[0].model}`)

  const target = 15000
  const basis = w.n >= 20 ? w : all
  const label = w.n >= 20 ? '去掉首次的样本' : `全部样本(去首次后仅 ${w.n} 个,<20 时 p95 不稳定)`
  console.log(
    `结论(基准 ${label}):p95 ${basis.p95}ms ${basis.p95 < target ? '<' : '>='} 目标 15000ms → ` +
      `${basis.p95 < target ? '达标' : '未达标'}`,
  )
  process.exit(basis.p95 < target ? 0 : 1)
}

main()
