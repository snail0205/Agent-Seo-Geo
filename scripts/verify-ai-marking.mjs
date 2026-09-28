/**
 * 内容可信度与 AI 合规标记的验证(PRD 8.1 低可信度标记 + PRD 11 合规 AI 辅助标记)。
 *
 * 三部分:
 *   A. 纯函数断言:直接 require 编译产物 dist/common/ai-disclosure.js,把评分规则与
 *      HTML 注入的各种畸形输入(head/body 缺失、已有标记、重复发布)都过一遍,
 *      并断言前端那份常量与后端一致(前端不能运行时拉这组常量,只能靠校验兜住漂移);
 *   B. 端到端:真实生成一篇「RAG 素材库为空」的文章(PRD 8.1 点名场景)→ 审核通过
 *      → 站内公开发布(/blog/:id)→ 外部 webhook 三种披露方式各发一次 → 断言收到的
 *      HTML 里确实有标记、发布记录与文章快照一致、报表 KPI 与文章数据自洽。
 *
 * 用法:
 *   node scripts/verify-ai-marking.mjs            # 跑完清理测试数据
 *   KEEP=1 node scripts/verify-ai-marking.mjs     # 保留测试数据便于手工查看
 */
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'

const require = createRequire(import.meta.url)
const base = process.env.API_BASE || 'http://127.0.0.1:3000'
const email = process.env.SEOGEO_EMAIL || 'admin@user.com'
const password = process.env.SEOGEO_PASSWORD || '12345678'
const KEEP = process.env.KEEP === '1'

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}

let cookie = ''
const created = { sites: [], articles: [] }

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

/** 全局 ResponseInterceptor 的 {status,trace_id,duration_ms,data,error} 信封 */
function unwrap(payload) {
  return payload && typeof payload === 'object' && 'data' in payload ? payload.data : payload
}

// ---------------- A. 纯函数 ----------------

function pureAssertions() {
  const mod = require('../nestjs-api/dist/common/ai-disclosure.js')
  const { scoreTrust, injectAiDisclosure, LOW_CONFIDENCE_THRESHOLD, normalizeAiDisclosure } = mod

  const ragEmpty = scoreTrust({ ragRequested: true, ragChunks: 0 })
  check(
    'A1 检索无命中 → 低可信度(PRD 8.1 点名场景)',
    ragEmpty.confidence === 60 && ragEmpty.lowConfidence === true && ragEmpty.reasons[0].code === 'rag_empty',
    `confidence=${ragEmpty.confidence} reasons=${ragEmpty.reasons.map((r) => r.code).join(',')}`,
  )

  const withRag = scoreTrust({ ragRequested: true, ragChunks: 6 })
  check('A2 命中素材 → 满分且不标低可信度', withRag.confidence === 100 && !withRag.lowConfidence, `confidence=${withRag.confidence}`)

  const disabled = scoreTrust({ ragRequested: false, ragChunks: null })
  check('A3 未启用 RAG → 扣 20 但仍不算低可信度', disabled.confidence === 80 && !disabled.lowConfidence, `confidence=${disabled.confidence}`)

  const degraded = scoreTrust({
    ragRequested: true,
    ragChunks: 0,
    stageCount: 4,
    degradedStages: ['intro', 'faq'],
    fallbackCount: 1,
  })
  check(
    'A4 检索无命中 + 2 段降级 + 1 次回退 → 扣分叠加',
    degraded.confidence === 20 && degraded.lowConfidence,
    `confidence=${degraded.confidence}(${degraded.reasons.map((r) => `${r.code}:-${r.penalty}`).join(' ')})`,
  )

  const clamp = scoreTrust({
    ragRequested: true,
    ragChunks: 0,
    degradedStages: Array.from({ length: 9 }, (_, i) => `s${i}`),
    fallbackCount: 3,
  })
  // 扣分上限 = 40(检索空) + 30(降级封顶) + 10(回退) = 80,所以最坏组合是 20 分,
  // scoreTrust 里那层 clamp(0,100) 是防御性的,当前权重下取不到 0 —— 这里断言的是
  // 「最坏组合仍然是个合法的正数分数」,而不是假装覆盖了 clamp 分支
  check(
    'A5 最坏组合(检索空 + 9 段降级 + 3 次回退)分数为 20,不会出现负分',
    clamp.confidence === 20 && clamp.confidence >= 0 && clamp.confidence <= 100,
    `confidence=${clamp.confidence}(degraded 扣分被封顶在 -${clamp.reasons.find((r) => r.code === 'degraded_stage')?.penalty})`,
  )

  check(
    'A6 未知披露方式回落到默认 meta,显式 none 被尊重',
    normalizeAiDisclosure('bogus') === 'meta' && normalizeAiDisclosure('none') === 'none',
    `bogus→${normalizeAiDisclosure('bogus')} none→${normalizeAiDisclosure('none')}`,
  )
  check('A7 低可信度阈值对外暴露为 60', LOW_CONFIDENCE_THRESHOLD === 60, `threshold=${LOW_CONFIDENCE_THRESHOLD}`)

  const fullDoc = '<html><head><title>t</title></head><body><h1>标题</h1><p>正文</p></body></html>'
  const meta = injectAiDisclosure(fullDoc, 'meta', { confidence: 60, lowConfidence: true })
  check(
    'A8 meta 模式把标记插进 head,并带出置信度与低可信度状态',
    meta.html.includes('<meta name="ai-generated" content="true">') &&
      meta.html.includes('ai-confidence') &&
      meta.html.includes('ai-review-status') &&
      meta.html.indexOf('ai-generated') < meta.html.indexOf('<h1>'),
    meta.markers.join(','),
  )
  const metaAgain = injectAiDisclosure(meta.html, 'meta', {})
  check(
    'A9 幂等:已有标记的内容不重复注入',
    metaAgain.html === meta.html && metaAgain.alreadyMarked === true,
    `markers=${metaAgain.markers.join(',')}`,
  )

  const fragment = '<h1>标题</h1><p>正文</p>'
  const fragMeta = injectAiDisclosure(fragment, 'meta', {})
  check(
    'A10 片段输入(无 head/body)自动补 head',
    fragMeta.html.startsWith('<head>') && fragMeta.html.includes('ai-generated') && fragMeta.html.includes('<h1>'),
    fragMeta.html.slice(0, 46).replace(/\n/g, ' '),
  )

  const htmlOnly = '<html lang="zh"><body><h1>标题</h1></body></html>'
  const htmlMeta = injectAiDisclosure(htmlOnly, 'meta', {})
  check(
    'A11 有 html 无 head 时在 html 内补 head',
    /<html lang="zh">\s*<head>/.test(htmlMeta.html) && htmlMeta.html.includes('ai-generated'),
    htmlMeta.html.slice(0, 52).replace(/\n/g, ' '),
  )

  const visible = injectAiDisclosure(fullDoc, 'visible', {
    generatedAt: '2026-01-02T03:04:05.000Z',
    confidence: 60,
    lowConfidence: true,
  })
  const visibleIndex = visible.html.indexOf('data-ai-disclosure="true"')
  check(
    'A12 visible 模式:meta + 正文顶部可见声明,且声明在 <h1> 之前',
    visible.html.includes('ai-generated') && visibleIndex > 0 && visibleIndex < visible.html.indexOf('<h1>'),
    visible.markers.join(','),
  )
  check(
    'A13 可见声明在低可信度时给出「未经充分核实」措辞并带生成日期',
    visible.html.includes('检索依据不足') && visible.html.includes('2026-01-02'),
    '含原因与日期',
  )

  const jsonld = injectAiDisclosure(fullDoc, 'jsonld', { confidence: 88 })
  const m = /<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/.exec(jsonld.html)
  let parsed = null
  try {
    parsed = m ? JSON.parse(m[1]) : null
  } catch {
    parsed = null
  }
  check(
    'A14 jsonld 模式插入合法 JSON-LD(aiGenerated + creator)',
    !!parsed && parsed.aiGenerated === true && parsed['@type'] === 'CreativeWork' && !!parsed.creator?.name,
    parsed ? JSON.stringify({ type: parsed['@type'], aiGenerated: parsed.aiGenerated, creator: parsed.creator?.name }) : '无法解析',
  )

  const none = injectAiDisclosure(fullDoc, 'none', {})
  check('A15 none 模式原样返回', none.html === fullDoc && none.markers.length === 0 && none.applied === 'none')

  const mixed = injectAiDisclosure(
    '<html><head><script type="application/ld+json">{"@type":"Article"}</script></head><body><p>x</p></body></html>',
    'jsonld',
    {},
  )
  check(
    'A16 不覆盖正文里已有的 JSON-LD(单独插一块)',
    (mixed.html.match(/application\/ld\+json/g) || []).length === 2 && mixed.html.includes('"@type":"Article"'),
    '原有 Article 与新增 CreativeWork 并存',
  )

  // 前端常量与后端一致(前端 JS 里没有这组常量,只能靠这里兜住漂移)
  const feSrc = readFileSync(new URL('../frontend/src/lib/ai-disclosure.ts', import.meta.url), 'utf8')
  const feThreshold = Number(/LOW_CONFIDENCE_THRESHOLD\s*=\s*(\d+)/.exec(feSrc)?.[1])
  const feModes = [...feSrc.matchAll(/\{\s*value:\s*"([a-z]+)",\s*label:/g)].map((x) => x[1])
  const feDefault = /DEFAULT_AI_DISCLOSURE:\s*AiDisclosureMode\s*=\s*"([a-z]+)"/.exec(feSrc)?.[1]
  check('A17 前端低可信度阈值与后端一致', feThreshold === LOW_CONFIDENCE_THRESHOLD, `前端=${feThreshold} 后端=${LOW_CONFIDENCE_THRESHOLD}`)
  check(
    'A18 前端披露选项与后端 AI_DISCLOSURE_MODES 完全一致',
    feModes.length === mod.AI_DISCLOSURE_MODES.length && feModes.every((v, i) => v === mod.AI_DISCLOSURE_MODES[i]),
    `前端=[${feModes.join(',')}] 后端=[${mod.AI_DISCLOSURE_MODES.join(',')}]`,
  )
  check('A19 前端默认披露方式与后端一致', feDefault === mod.DEFAULT_AI_DISCLOSURE, `前端=${feDefault} 后端=${mod.DEFAULT_AI_DISCLOSURE}`)

  // ---- 人工修正(PRD 8.1 低可信度标记的可修复路径) ----
  const { applyHumanAdjustment, trustFromStored, HUMAN_TRUST_ACTIONS } = mod
  const base = scoreTrust({ ragRequested: true, ragChunks: 0 })
  const reviewed = applyHumanAdjustment(base, { kind: 'human_reviewed', actor: 'admin@user.com' })
  check(
    'A20 审核通过把低可信度抬到 80,并留下可读依据',
    reviewed.confidence === 80 &&
      !reviewed.lowConfidence &&
      reviewed.reasons.some((r) => r.code === 'human_reviewed' && r.penalty === -20),
    `60 → ${reviewed.confidence},原因 ${reviewed.reasons.map((r) => `${r.code}${r.penalty > 0 ? `-${r.penalty}` : `+${-r.penalty}`}`).join(' ')}`,
  )
  const reviewedTwice = applyHumanAdjustment(reviewed, { kind: 'human_reviewed' })
  check('A21 同一人工动作重复触发不叠分(幂等)', reviewedTwice.confidence === reviewed.confidence, `仍为 ${reviewedTwice.confidence}`)

  const rewritten = applyHumanAdjustment(reviewed, { kind: 'human_rewrite' })
  check(
    'A22 人工改写再叠加一档(80 → 90)',
    rewritten.confidence === 90 && rewritten.reasons.length === 3,
    `80 → ${rewritten.confidence}`,
  )

  const overridden = applyHumanAdjustment(rewritten, {
    kind: 'manual_override',
    target: 35,
    note: '事实核对后下调',
    actor: 'admin@user.com',
  })
  check(
    'A23 手工设定精确生效,且能下调(人工也可能认为不可信)',
    overridden.confidence === 35 && overridden.lowConfidence,
    `90 → ${overridden.confidence},账本 ${overridden.reasons.map((r) => `${r.code}${r.penalty >= 0 ? `-${r.penalty}` : `+${-r.penalty}`}`).join(' ')}`,
  )
  const reOverridden = applyHumanAdjustment(overridden, { kind: 'manual_override', target: 88, note: '补齐来源后重新评估' })
  check(
    'A24 重复手工设定只保留一条 manual_override 且分数准确',
    reOverridden.confidence === 88 &&
      reOverridden.reasons.filter((r) => r.code === 'manual_override').length === 1 &&
      reOverridden.reasons.some((r) => r.detail.includes('原 35 分')),
    `35 → ${reOverridden.confidence}(记录差额与原分)`,
  )
  check(
    'A25 账本自洽:confidence 恒等于 100 - sum(penalty)',
    reOverridden.reasons.reduce((s, r) => s + r.penalty, 0) === 100 - reOverridden.confidence,
    `sum=${reOverridden.reasons.reduce((s, r) => s + r.penalty, 0)} → ${reOverridden.confidence}`,
  )
  const legacy = trustFromStored(70, null)
  check(
    'A26 只有分数没有原因清单的历史数据可被修正(补一条 legacy_score)',
    legacy.confidence === 70 && legacy.reasons[0]?.code === 'legacy_score',
    `confidence=${legacy.confidence}`,
  )
  check(
    'A27 人工动作的加分档位对外可读',
    HUMAN_TRUST_ACTIONS.human_reviewed.credit === 20 && HUMAN_TRUST_ACTIONS.human_rewrite.credit === 10,
    `审核 +${HUMAN_TRUST_ACTIONS.human_reviewed.credit} / 改写 +${HUMAN_TRUST_ACTIONS.human_rewrite.credit}`,
  )
  console.log('')
}

// ---------------- B. 端到端 ----------------

async function startMockReceiver() {
  const received = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      try {
        received.push(JSON.parse(body))
      } catch {
        received.push({ raw: body })
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ id: `mock-${received.length}`, url: `http://127.0.0.1/mock/${received.length}` }))
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, received, port: server.address().port }
}

async function main() {
  pureAssertions()

  const raw = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (raw.status !== 200) throw new Error(`登录失败 ${raw.status}`)
  cookie = (raw.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ')
  console.log(`已登录 ${email}\n`)

  const mock = await startMockReceiver()
  console.log(`mock webhook 接收端就绪:http://127.0.0.1:${mock.port}\n`)

  const projectId = 1

  try {
    // ---- 1. 生成一篇「素材库为空」的文章 ----
    const keyword = `可信度标记校验 ${Date.now()}`
    const outline = {
      title: '可信度标记校验用文章',
      meta_description: '用于验证低可信度标记与 AI 披露注入。',
      sections: [{ type: 'h2', text: '检索空场景', suggestions: '' }],
    }
    const gen = await call('/api/articles', {
      method: 'POST',
      body: JSON.stringify({ keyword, outline, with_rag: true, staged: true, project_id: projectId }),
    })
    const genData = unwrap(gen.json)
    if (!genData?.article?.id) throw new Error(`生成失败 ${gen.status}: ${gen.text.slice(0, 300)}`)
    const articleId = genData.article.id
    created.articles.push(articleId)
    check(
      'B1 生成结果直接带回可信度(检索无命中 → 低可信度)',
      genData.trust?.confidence === 60 && genData.trust?.lowConfidence === true,
      `confidence=${genData.trust?.confidence} reasons=${genData.trust?.reasons?.map((r) => r.code).join(',')}`,
    )

    const articleRow = unwrap((await call(`/api/articles/${articleId}`)).json)
    check(
      'B2 文章落库:ai_generated=true、confidence=60、原因可读',
      articleRow.aiGenerated === true &&
        Number(articleRow.confidence) === 60 &&
        Array.isArray(articleRow.confidenceReasons) &&
        articleRow.confidenceReasons[0]?.code === 'rag_empty',
      `ai_generated=${articleRow.aiGenerated} confidence=${articleRow.confidence} reason="${String(articleRow.confidenceReasons?.[0]?.detail).slice(0, 22)}…"`,
    )

    // ---- 2. 站点配置:可见披露 / 不标注 / 不传默认 ----
    const siteVisible = unwrap(
      (
        await call('/api/cms/sites', {
          method: 'POST',
          body: JSON.stringify({
            project_id: projectId,
            name: `校验-可见披露 ${Date.now()}`,
            kind: 'webhook',
            base_url: `http://127.0.0.1:${mock.port}/hook`,
            ai_disclosure: 'visible',
          }),
        })
      ).json,
    )
    created.sites.push(siteVisible.id)
    check('B3 站点披露策略可配置并回显', siteVisible.aiDisclosure === 'visible', `site#${siteVisible.id} aiDisclosure=${siteVisible.aiDisclosure}`)

    const siteNone = unwrap(
      (
        await call('/api/cms/sites', {
          method: 'POST',
          body: JSON.stringify({
            project_id: projectId,
            name: `校验-不标注 ${Date.now()}`,
            kind: 'webhook',
            base_url: `http://127.0.0.1:${mock.port}/hook`,
            ai_disclosure: 'none',
          }),
        })
      ).json,
    )
    created.sites.push(siteNone.id)
    const siteMeta = unwrap(
      (
        await call('/api/cms/sites', {
          method: 'POST',
          body: JSON.stringify({
            project_id: projectId,
            name: `校验-默认策略 ${Date.now()}`,
            kind: 'webhook',
            base_url: `http://127.0.0.1:${mock.port}/hook`,
          }),
        })
      ).json,
    )
    created.sites.push(siteMeta.id)
    check('B4 不传披露方式时默认 meta(合规优先)', siteMeta.aiDisclosure === 'meta', `site#${siteMeta.id}`)

    const disc = unwrap((await call(`/api/cms/sites/${siteVisible.id}/disclosure?project_id=${projectId}`)).json)
    check(
      'B5 站点披露查询接口返回方式与中文说明',
      disc.aiDisclosure === 'visible' && typeof disc.label === 'string' && disc.label.length > 0,
      `${disc.aiDisclosure} / ${disc.label}`,
    )

    // ---- 3. 审核通过后才能发布 ----
    await call(`/api/articles/${articleId}/submit`, { method: 'POST', body: JSON.stringify({}) })
    const approved = unwrap(
      (await call(`/api/articles/${articleId}/approve`, { method: 'POST', body: JSON.stringify({ note: '校验用' }) })).json,
    )
    check('B6 文章审核通过(发布闸门)', approved.status === 'approved', `status=${approved.status}`)

    // ---- 4. 站内发布路径:外部链接不谎报披露,站内公开页如实注入 ----
    const withExternalUrl = unwrap(
      (
        await call(`/api/articles/${articleId}/publish`, {
          method: 'POST',
          body: JSON.stringify({ url: 'https://example.com/manual-post' }),
        })
      ).json,
    )
    check(
      'B7 填外部链接发布时不记披露凭据(那个页面上有什么我们并不知道)',
      withExternalUrl.status === 'published' && !withExternalUrl.aiDisclosure && withExternalUrl.publishedUrl === 'https://example.com/manual-post',
      `status=${withExternalUrl.status} ai_disclosure=${withExternalUrl.aiDisclosure ?? 'null'}`,
    )

    const internal = unwrap(
      (await call(`/api/articles/${articleId}/publish`, { method: 'POST', body: JSON.stringify({ url: '' }) })).json,
    )
    check(
      'B8 已发布文章可再次发布(合规修复路径),并记下站内披露快照',
      internal.aiDisclosure === 'meta' && !!internal.aiMarkedAt && String(internal.publishedUrl).includes('/blog/'),
      `ai_disclosure=${internal.aiDisclosure} publishedUrl=${internal.publishedUrl}`,
    )
    const blogHtml = await (await fetch(`${base}/blog/${articleId}`)).text()
    check(
      'B9 站内公开页自动注入 AI 披露 meta 标记(渲染时注入,不改库里的正文)',
      blogHtml.includes('<meta name="ai-generated" content="true">') && blogHtml.includes('ai-confidence'),
      `公开页 ${blogHtml.length} 字符`,
    )
    const articleAfterInternal = unwrap((await call(`/api/articles/${articleId}`)).json)
    check(
      'B10 标记只出现在渲染产物里,库中正文保持原样',
      !String(articleAfterInternal.contentHtml ?? '').includes('ai-generated') &&
        blogHtml.indexOf('ai-generated') < blogHtml.indexOf('<article>'),
      '库里正文无标记,公开页标记在 head 内',
    )

    // ---- 5. 按站点默认(visible)发布到 webhook ----
    const pub1 = unwrap(
      (
        await call('/api/cms/publish', {
          method: 'POST',
          body: JSON.stringify({ project_id: projectId, article_id: articleId, site_id: siteVisible.id, status: 'publish' }),
        })
      ).json,
    )
    const got1 = mock.received[mock.received.length - 1]
    check(
      'B11 发布响应回报本次披露方式与标记清单',
      pub1.ai?.disclosure === 'visible' && pub1.ai?.markers?.includes('visible:disclosure-paragraph'),
      `disclosure=${pub1.ai?.disclosure} markers=${pub1.ai?.markers?.join(',')}`,
    )
    check(
      'B12 发出去的 HTML 里确实有 meta 标记与可见声明',
      typeof got1?.html === 'string' &&
        got1.html.includes('<meta name="ai-generated" content="true">') &&
        got1.html.includes('data-ai-disclosure="true"'),
      `html=${got1?.html?.length ?? 0} 字符`,
    )
    check(
      'B13 webhook 收到结构化合规副本(审核已把可信度抬到 80)',
      got1?.ai?.generated === true && got1.ai.lowConfidence === false && Number(got1.ai.confidence) === 80,
      JSON.stringify(got1?.ai),
    )

    const afterPublish = unwrap((await call(`/api/articles/${articleId}`)).json)
    check(
      'B14 文章上的披露快照更新为最近一次发布',
      afterPublish.aiDisclosure === 'visible' && !!afterPublish.aiMarkedAt,
      `ai_disclosure=${afterPublish.aiDisclosure}`,
    )
    const records1 = unwrap((await call(`/api/cms/records/article/${articleId}?project_id=${projectId}`)).json)
    check('B15 发布记录留痕披露方式', records1[0]?.disclosure === 'visible', `record#${records1[0]?.id} disclosure=${records1[0]?.disclosure}`)

    // ---- 6. 单次覆盖为 meta ----
    const pub2 = unwrap(
      (
        await call('/api/cms/publish', {
          method: 'POST',
          body: JSON.stringify({
            project_id: projectId,
            article_id: articleId,
            site_id: siteVisible.id,
            status: 'draft',
            ai_disclosure: 'meta',
          }),
        })
      ).json,
    )
    const got2 = mock.received[mock.received.length - 1]
    check(
      'B16 单次发布可覆盖站点策略(visible → meta)',
      pub2.ai?.disclosure === 'meta' && got2.html.includes('ai-generated') && !got2.html.includes('data-ai-disclosure="true"'),
      `disclosure=${pub2.ai?.disclosure},可见声明已不再注入`,
    )

    // ---- 7. 站点策略为 none 时明确不标注 ----
    const pub3 = unwrap(
      (
        await call('/api/cms/publish', {
          method: 'POST',
          body: JSON.stringify({ project_id: projectId, article_id: articleId, site_id: siteNone.id, status: 'draft' }),
        })
      ).json,
    )
    const got3 = mock.received[mock.received.length - 1]
    check(
      'B17 none 策略下不注入任何标记(显式不标注被尊重)',
      pub3.ai?.disclosure === 'none' && !got3.html.includes('ai-generated') && !got3.html.includes('data-ai-disclosure'),
      `html 里无标记,长度 ${got3?.html?.length ?? 0}`,
    )
    check(
      'B18 none 策略下 webhook 仍带合规元数据(generated=true, disclosure=none)',
      got3?.ai?.generated === true && got3.ai.disclosure === 'none',
      JSON.stringify(got3?.ai),
    )

    // ---- 8. 报表 KPI ----
    const kpi = unwrap((await call(`/api/reports/kpi?project_id=${projectId}`)).json)
    const lowMetric = kpi.compliance?.metrics?.find((m) => m.key === 'low_confidence_rate')
    const coverMetric = kpi.compliance?.metrics?.find((m) => m.key === 'ai_disclosure_coverage')
    const list = unwrap((await call(`/api/articles?project_id=${projectId}`)).json) ?? []

    // 低可信度占比与文章数据自洽,而不是假设"库里只有本次这篇":
    // 残留数据(上一次中断留下的文章)不该让这条断言假红
    const scoredRows = list.filter((a) => a.confidence != null)
    const lowRows = scoredRows.filter((a) => Number(a.confidence) <= 60)
    const expectedLowRate = scoredRows.length ? Math.round((1000 * lowRows.length) / scoredRows.length) / 10 : null
    check(
      'B19 报表新增「低可信度内容占比」且与 PRD 六项指标分开统计',
      !!lowMetric && lowMetric.samples === scoredRows.length && lowMetric.actual === expectedLowRate,
      `samples=${lowMetric?.samples} actual=${lowMetric?.actual}% · 直接统计 ${lowRows.length}/${scoredRows.length}(本次文章已被审核抬到 80)`,
    )

    // 覆盖率必须与文章数据自洽:分母=已对外发布的 AI 文章,分子=其中带披露的
    const expectedDen = list.filter((a) => a.aiGenerated && a.publishedAt).length
    const expectedNum = list.filter(
      (a) => a.aiGenerated && a.publishedAt && a.aiDisclosure && a.aiDisclosure !== 'none',
    ).length
    check(
      'B20 披露覆盖率与文章数据自洽(含站内发布路径)',
      coverMetric?.samples === expectedDen && coverMetric?.details?.disclosedArticles === expectedNum,
      `KPI: ${coverMetric?.details?.disclosedArticles}/${coverMetric?.samples} · 直接统计: ${expectedNum}/${expectedDen} · 未披露 ${coverMetric?.details?.publishedWithoutDisclosure} 篇`,
    )
    check(
      'B21 未披露的已发布文章被如实列出(不粉饰旧数据)',
      Number(coverMetric?.details?.publishedWithoutDisclosure ?? -1) === expectedDen - expectedNum,
      `未披露 ${coverMetric?.details?.publishedWithoutDisclosure} 篇(历史手工填外部链接发布的文章没有披露凭据)`,
    )

    const reasonKeys = (kpi.compliance?.trustReasons ?? []).map((r) => r.key)
    check('B22 低可信度原因分组可读', reasonKeys.includes('rag_empty'), `reasons=${reasonKeys.join(',')}`)
    const modes = (kpi.compliance?.disclosures ?? []).map((d) => d.key)
    check(
      'B23 披露方式分布覆盖 visible / meta / none',
      ['visible', 'meta', 'none'].every((m) => modes.includes(m)),
      `modes=${modes.join(',')}`,
    )
    check(
      'B24 PRD 2.2 六项指标不受影响(仍为 6 条)',
      Array.isArray(kpi.metrics) && kpi.metrics.length === 6,
      `metrics=${kpi.metrics?.map((m) => m.key).join(',')}`,
    )

    // ---- 9. 人工修正可信度(PRD 8.1 低可信度的可修复路径) ----
    const kpiBefore = unwrap((await call(`/api/reports/kpi?project_id=${projectId}`)).json)
    const humanBefore = kpiBefore.metrics.find((m) => m.key === 'human_edit_rate')

    const edited = unwrap(
      (
        await call(`/api/articles/${articleId}`, {
          method: 'PATCH',
          body: JSON.stringify({ content_html: `${articleAfterInternal.contentHtml}\n<p>人工补充来源说明。</p>` }),
        })
      ).json,
    )
    check(
      'C1 人工改写正文 → 再自动加回一档(80 → 90)并留痕',
      Number(edited.confidence) === 90 &&
        (edited.confidenceReasons ?? []).some((r) => r.code === 'human_rewrite') &&
        !!edited.confidenceAdjustedAt,
      `confidence=${edited.confidence} 原因=${(edited.confidenceReasons ?? []).map((r) => r.code).join(',')}`,
    )

    const lowered = unwrap(
      (
        await call(`/api/articles/${articleId}/confidence`, {
          method: 'POST',
          body: JSON.stringify({ confidence: 35, note: '核对后发现关键数据无来源，先下调' }),
        })
      ).json,
    )
    check(
      'C2 手工设定精确生效并可下调(90 → 35,重新标为低可信度)',
      Number(lowered.confidence) === 35 && lowered.reasons.some((r) => r.code === 'manual_override'),
      `confidence=${lowered.confidence}`,
    )
    const afterAdjust = unwrap((await call(`/api/articles/${articleId}`)).json)
    check(
      'C3 修正留痕可追溯(操作者 + 原因 + 时间)',
      afterAdjust.confidenceAdjustedBy === email &&
        afterAdjust.confidenceReasons.some((r) => r.code === 'manual_override' && r.detail.includes('admin@user.com')),
      `by=${afterAdjust.confidenceAdjustedBy} detail="${afterAdjust.confidenceReasons.find((r) => r.code === 'manual_override')?.detail}"`,
    )

    const badNote = await call(`/api/articles/${articleId}/confidence`, {
      method: 'POST',
      body: JSON.stringify({ confidence: 90, note: '短' }),
    })
    const badScore = await call(`/api/articles/${articleId}/confidence`, {
      method: 'POST',
      body: JSON.stringify({ confidence: 130, note: '超出范围的分值' }),
    })
    check(
      'C4 缺说明或分值越界一律拒绝(避免出现无法回溯的分数)',
      badNote.status === 400 && badScore.status === 400,
      `短说明=${badNote.status} 越界分值=${badScore.status}`,
    )

    const kpiAfter = unwrap((await call(`/api/reports/kpi?project_id=${projectId}`)).json)
    const humanAfter = kpiAfter.metrics.find((m) => m.key === 'human_edit_rate')
    check(
      'C5 人工修改比例只认正文改写,不被可信度修正污染',
      Number(humanAfter.details.manualHtmlSubmits) - Number(humanBefore.details.manualHtmlSubmits) === 1 &&
        Number(humanAfter.details.rewrittenSections) === Number(humanBefore.details.rewrittenSections),
      `整篇提交 +${Number(humanAfter.details.manualHtmlSubmits) - Number(humanBefore.details.manualHtmlSubmits)}(仅 1 次正文编辑),段落改写未变`,
    )
    const lowAfter = kpiAfter.compliance.metrics.find((m) => m.key === 'low_confidence_rate')
    const listAfter = unwrap((await call(`/api/articles?project_id=${projectId}`)).json) ?? []
    const scoredAfter = listAfter.filter((a) => a.confidence != null)
    const lowAfterRows = scoredAfter.filter((a) => Number(a.confidence) <= 60)
    const expectedAfterRate = scoredAfter.length
      ? Math.round((1000 * lowAfterRows.length) / scoredAfter.length) / 10
      : null
    check(
      'C6 修正后报表可信度口径同步(与文章数据自洽,含人工修正篇数)',
      Number(lowAfter.details.humanAdjusted) >= 1 &&
        lowAfter.samples === scoredAfter.length &&
        lowAfter.actual === expectedAfterRate,
      `humanAdjusted=${lowAfter.details.humanAdjusted} · samples=${lowAfter.samples} actual=${lowAfter.actual}% · 直接统计 ${lowAfterRows.length}/${scoredAfter.length}`,
    )

    // 审核通过自动加分:另生成一篇走完整流程(提交审核 → 通过)
    const gen2 = unwrap(
      (
        await call('/api/articles', {
          method: 'POST',
          body: JSON.stringify({
            keyword: `${keyword} 审核路径`,
            outline: { ...outline, title: '审核路径校验用文章' },
            with_rag: true,
            staged: false,
            project_id: projectId,
          }),
        })
      ).json,
    )
    const article2 = gen2.article.id
    created.articles.push(article2)
    check('C7 第二篇文章初始也是低可信度(60)', gen2.trust?.confidence === 60, `confidence=${gen2.trust?.confidence}`)
    await call(`/api/articles/${article2}/submit`, { method: 'POST', body: JSON.stringify({}) })
    const approved2 = unwrap(
      (await call(`/api/articles/${article2}/approve`, { method: 'POST', body: JSON.stringify({ note: '人工核对通过' }) })).json,
    )
    check(
      'C8 审核通过 → 可信度自动抬到 80 且不再标低可信度',
      Number(approved2.confidence) === 80 &&
        (approved2.confidenceReasons ?? []).some((r) => r.code === 'human_reviewed' && r.penalty === -20),
      `60 → ${approved2.confidence}`,
    )
    const approvedAgain = unwrap(
      (await call(`/api/articles/${article2}/confidence`, {
        method: 'POST',
        body: JSON.stringify({ confidence: 80, note: '再次确认分值不变' }),
      })).json,
    )
    check(
      'C9 修正到相同分值不会把人工加分算两遍',
      Number(approvedAgain.confidence) === 80,
      `仍为 ${approvedAgain.confidence}`,
    )
  } finally {
    if (KEEP) {
      console.log('\nKEEP=1:保留测试数据(文章与站点)')
    } else {
      for (const id of created.sites) await call(`/api/cms/sites/${id}?project_id=1`, { method: 'DELETE' })
      for (const id of created.articles) await call(`/api/articles/${id}`, { method: 'DELETE' })
    }
    mock.server.close()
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
