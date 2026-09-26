/**
 * 内容可信度与 AI 合规标记(PRD 8.1「检索为空…结果需打低可信度标记」+ PRD 11 合规
 * 「内容结果需支持 AI 辅助标记」)。
 *
 * 两件事放在一个文件里,是因为它们总成对出现:先判断「这份内容的依据是否充分」,
 * 再把结论连同「AI 参与了生成」这一事实写进要对外发出的 HTML。
 *
 * 全部是纯函数,不依赖 Nest 容器:便于 scripts/verify-ai-marking.mjs 直接断言,
 * 也避免把这段规则散落到服务里(规则一散,标记口径就会漂移)。
 */

/** 低于/等于该分数视为「低可信度」,需要在文章库与发布产物上显式标记 */
export const LOW_CONFIDENCE_THRESHOLD = 60

export interface TrustReason {
  /** 机器可读的原因码,用于报表分组 */
  code: string
  /** 人类可读的说明,直接展示在文章库 tooltip 上 */
  detail: string
  /**
   * 对可信度的作用量:正数 = 扣分,负数 = 人工加回的分。
   * 允许为负是为了让「生成依据」与「人工干预」共用同一份账本 ——
   * confidence 恒等于 100 - sum(penalty),不会出现两套分数互相打架。
   */
  penalty: number
}

export interface TrustInput {
  /** 本次生成是否请求了 RAG 检索 */
  ragRequested: boolean
  /** 实际命中的素材块数;null = 未回传(例如前端挑版本时后端拿不到检索结果) */
  ragChunks: number | null
  /** 分段写作的段数(0 或未传 = 非分段生成) */
  stageCount?: number
  /** 生成失败被降级跳过的阶段 key */
  degradedStages?: string[]
  /** 模型回退次数(PRD 11 要求记录) */
  fallbackCount?: number
}

export interface TrustResult {
  /** 0~100,越高表示生成依据越充分 */
  confidence: number
  lowConfidence: boolean
  reasons: TrustReason[]
}

/**
 * 可信度评分。
 *
 * 规则刻意做得「保守且可解释」:每一项扣分都对应一个能说清楚的原因,而不是
 * 拿 SEO 分或模型自评糊一个数字 —— 可信度要回答的是「内容有没有依据」,
 * 这与「写得好不好」(seo_score)是两个维度。
 *
 * - 请求了 RAG 但一块素材都没命中(PRD 8.1 点名的场景):-40;
 * - 请求了 RAG 但拿不到命中数(前端挑版本):-10,证据缺失但不足以判定无依据;
 * - 没请求 RAG(用户主动关掉):-20;
 * - 每个降级跳过的阶段:-15,最多累计 -30(降级是局部失败,不等于整篇无依据);
 * - 发生模型回退:-10。
 */
export function scoreTrust(input: TrustInput): TrustResult {
  const reasons: TrustReason[] = []

  if (input.ragRequested) {
    if (input.ragChunks === 0) {
      reasons.push({
        code: 'rag_empty',
        detail: '已请求检索但素材库没有命中,正文在无外部依据的情况下生成',
        penalty: 40,
      })
    } else if (input.ragChunks == null) {
      reasons.push({
        code: 'rag_unverified',
        detail: '未回传素材命中数,无法确认正文是否基于检索到的素材',
        penalty: 10,
      })
    }
  } else {
    reasons.push({
      code: 'rag_disabled',
      detail: '生成时未启用 RAG 素材检索',
      penalty: 20,
    })
  }

  const degraded = (input.degradedStages ?? []).filter((s) => !!s)
  if (degraded.length > 0) {
    // 降级阶段逐个扣分但设上限:局部失败说明质量有缺口,不该直接判成"无依据"
    const penalty = Math.min(30, degraded.length * 15)
    reasons.push({
      code: 'degraded_stage',
      detail: `${degraded.length} 个阶段生成失败被降级跳过(${degraded.slice(0, 5).join(' / ')})`,
      penalty,
    })
  }

  if ((input.fallbackCount ?? 0) > 0) {
    reasons.push({
      code: 'model_fallback',
      detail: `生成过程中发生 ${input.fallbackCount} 次模型回退`,
      penalty: 10,
    })
  }

  const penalty = reasons.reduce((sum, r) => sum + r.penalty, 0)
  const confidence = clampConfidence(100 - penalty)
  return { confidence, lowConfidence: confidence <= LOW_CONFIDENCE_THRESHOLD, reasons }
}

function clampConfidence(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)))
}

// ---------- 人工修正 ----------

/** 人工干预的种类。credit 为「加回多少分」,以负 penalty 形式记入原因清单 */
export const HUMAN_TRUST_ACTIONS = {
  /** 人工审核通过:审过的人对内容负责,给一个下限(60 → 80) */
  human_reviewed: { label: '人工审核通过', credit: 20 },
  /** 人工改写正文:整篇或分段重写后依据性提升 */
  human_rewrite: { label: '正文经人工改写', credit: 10 },
  /** 显式手工设定目标分:分值由人给,账本记录差额 */
  manual_override: { label: '人工复核后手工设定', credit: 0 },
} as const

export type HumanTrustAction = keyof typeof HUMAN_TRUST_ACTIONS

export interface HumanAdjustmentInput {
  kind: HumanTrustAction
  /** 仅 manual_override 使用:期望的目标分 */
  target?: number
  /** 说明(manual_override 必填,写进留痕) */
  note?: string
  /** 操作者(账号邮箱),写进原因与留痕 */
  actor?: string | null
}

/**
 * 把人工干预叠加到生成时的可信度账本上。
 *
 * 为什么用「负扣分」而不是另存一个人工分:可信度只应该有一个数字,但它必须能
 * 回答「为什么是这个数」。把人工动作作为一条带负 penalty 的原因记进同一份清单,
 * 分数与账本天然自洽(confidence = 100 - sum),审核通过从 60 抬到 80 时,
 * 界面上能同时看到「检索无命中 -40」和「人工审核通过 +20」两条依据。
 *
 * 幂等:同一动作重复触发(例如正文被多次保存)不会叠加第二份加分。
 */
export function applyHumanAdjustment(current: TrustResult, input: HumanAdjustmentInput): TrustResult {
  const reasons = (current.reasons ?? []).filter((r) => !!r && typeof r.code === 'string')

  if (input.kind === 'manual_override') {
    const target = clampConfidence(Number(input.target ?? current.confidence))
    // 先摘掉上一次的人工设定,再按「差额」记账:重复设定永远只留一条 manual_override。
    // 注意这里不能把差额算成「当前分 - 目标分」的简单差,因为其余原因的合计分可能
    // 因为人工加分而超过 100(例如 60 分被审核抬到 80 再改写抬到 90),必须直接解
    // 100 - (baseSum + penalty) = target 这个方程,否则重复设定后分数会漂移。
    const base = reasons.filter((r) => r.code !== 'manual_override')
    const baseSum = base.reduce((sum, r) => sum + r.penalty, 0)
    const previous = current.confidence
    const actor = input.actor ? `${input.actor} ` : ''
    const next = [
      ...base,
      {
        code: 'manual_override',
        detail: `${actor}人工设定为 ${target} 分${input.note ? `:${input.note}` : ''}(原 ${previous} 分)`,
        penalty: 100 - baseSum - target,
      },
    ]
    const confidence = clampConfidence(100 - next.reduce((sum, r) => sum + r.penalty, 0))
    return { confidence, lowConfidence: confidence <= LOW_CONFIDENCE_THRESHOLD, reasons: next }
  }

  const meta = HUMAN_TRUST_ACTIONS[input.kind]
  if (reasons.some((r) => r.code === input.kind)) {
    // 已有该动作:只刷新说明(操作者可能变了),不再加一次分
    const next = reasons.map((r) =>
      r.code === input.kind ? { ...r, detail: `${input.actor ? `${input.actor} ` : ''}${meta.label}(可信度 +${meta.credit})` } : r,
    )
    const confidence = clampConfidence(100 - next.reduce((sum, r) => sum + r.penalty, 0))
    return { confidence, lowConfidence: confidence <= LOW_CONFIDENCE_THRESHOLD, reasons: next }
  }

  const next = [
    ...reasons,
    {
      code: input.kind,
      detail: `${input.actor ? `${input.actor} ` : ''}${meta.label}(可信度 +${meta.credit})`,
      penalty: -meta.credit,
    },
  ]
  const confidence = clampConfidence(100 - next.reduce((sum, r) => sum + r.penalty, 0))
  return { confidence, lowConfidence: confidence <= LOW_CONFIDENCE_THRESHOLD, reasons: next }
}

/** 从库里已有的分数 + 原因重建账本(供修正时叠加),原因缺失时以分数兜底 */
export function trustFromStored(confidence: number | null, reasons: unknown): TrustResult {
  const list = Array.isArray(reasons)
    ? (reasons as TrustReason[]).filter((r) => r && typeof r.code === 'string' && typeof r.penalty === 'number')
    : []
  const value = confidence == null ? null : clampConfidence(Number(confidence))
  if (list.length === 0 && value != null) {
    // 老数据只有分数没有原因清单:补一条说明,避免修正后账本对不上分数
    return {
      confidence: value,
      lowConfidence: value <= LOW_CONFIDENCE_THRESHOLD,
      reasons: [{ code: 'legacy_score', detail: '历史数据仅有分数,无扣分明细', penalty: 100 - value }],
    }
  }
  const computed = clampConfidence(100 - list.reduce((sum, r) => sum + r.penalty, 0))
  return {
    confidence: value ?? computed,
    lowConfidence: (value ?? computed) <= LOW_CONFIDENCE_THRESHOLD,
    reasons: list,
  }
}

// ---------- 披露标记 ----------

/** 披露方式。none 是显式「不标注」,用于站点本身已有其他合规声明的场景 */
export const AI_DISCLOSURE_MODES = ['none', 'meta', 'jsonld', 'visible'] as const
export type AiDisclosureMode = (typeof AI_DISCLOSURE_MODES)[number]

export const AI_DISCLOSURE_LABELS: Record<AiDisclosureMode, string> = {
  none: '不标注',
  meta: 'HTML meta 标记(机器可读)',
  jsonld: 'JSON-LD 结构化标记(机器可读)',
  visible: 'meta + 正文可见声明(人可读)',
}

/** 默认披露方式:合规优先,机器可读标记对站点渲染没有影响 */
export const DEFAULT_AI_DISCLOSURE: AiDisclosureMode = 'meta'

export function isAiDisclosureMode(value: unknown): value is AiDisclosureMode {
  return typeof value === 'string' && (AI_DISCLOSURE_MODES as readonly string[]).includes(value)
}

/** 归一化外部传入的披露方式:非法/缺省一律回落到站点默认或全局默认 */
export function normalizeAiDisclosure(value: unknown, fallback: AiDisclosureMode = DEFAULT_AI_DISCLOSURE): AiDisclosureMode {
  return isAiDisclosureMode(value) ? value : fallback
}

export interface DisclosureContext {
  /** 内容生成时间(可见声明里写出来,便于人工审核对照) */
  generatedAt?: Date | string | null
  confidence?: number | null
  lowConfidence?: boolean
  agentName?: string
}

export interface DisclosureResult {
  html: string
  applied: AiDisclosureMode
  /** 实际插入的标记清单,写进发布记录,便于事后核对"到底标了什么" */
  markers: string[]
  /** 内容里本来就带同一套标记:重复发布不重复注入 */
  alreadyMarked: boolean
}

const META_RE = /<meta[^>]+name=["']ai-generated["']/i
const VISIBLE_RE = /data-ai-disclosure=/i

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function agentName(ctx: DisclosureContext): string {
  return ctx.agentName || process.env.AI_AGENT_NAME || 'SeoGeo Agent'
}

function metaBlock(ctx: DisclosureContext): { html: string; markers: string[] } {
  const tags = [
    '<meta name="ai-generated" content="true">',
    `<meta name="generator" content="${escapeAttr(agentName(ctx))}">`,
  ]
  const markers = ['meta:ai-generated', 'meta:generator']
  if (ctx.confidence != null) {
    tags.push(`<meta name="ai-confidence" content="${Math.round(Number(ctx.confidence))}">`)
    markers.push('meta:ai-confidence')
  }
  if (ctx.lowConfidence) {
    tags.push('<meta name="ai-review-status" content="low-confidence">')
    markers.push('meta:ai-review-status')
  }
  return { html: tags.join('\n'), markers }
}

function jsonLdBlock(ctx: DisclosureContext): string {
  // 单独插一个 script,不去改写正文里已有的 JSON-LD:合并别人写的结构化数据
  // 风险高(可能是 Article / FAQPage / BreadcrumbList),拆开更安全
  const payload: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'CreativeWork',
    aiGenerated: true,
    creator: { '@type': 'SoftwareApplication', name: agentName(ctx) },
  }
  if (ctx.confidence != null) payload.aiConfidence = Math.round(Number(ctx.confidence))
  if (ctx.lowConfidence) payload.aiReviewStatus = 'low-confidence'
  return `<script type="application/ld+json">\n${JSON.stringify(payload, null, 2)}\n</script>`
}

function visibleBlock(ctx: DisclosureContext): string {
  const when = ctx.generatedAt ? new Date(ctx.generatedAt) : null
  const whenText = when && !Number.isNaN(when.getTime()) ? `,生成于 ${when.toISOString().slice(0, 10)}` : ''
  const reviewText = ctx.lowConfidence
    ? '本文由 AI 辅助生成,检索依据不足,尚未经过充分人工核实,请谨慎参考。'
    : '本文由 AI 辅助生成并经人工审核后发布。'
  return (
    `<p data-ai-disclosure="true" style="margin:0 0 16px;padding:8px 12px;border-left:3px solid #7E67F6;` +
    `background:#F8F9FD;font-size:13px;line-height:1.6;color:#475569">${reviewText}${whenText}。` +
    `标记方式:${AI_DISCLOSURE_LABELS.visible}。</p>`
  )
}

/** 插到 <head> 内;没有 head 就造一个,保证标记一定能被爬虫读到 */
function insertInHead(html: string, block: string): string {
  const head = /<head[^>]*>/i.exec(html)
  if (head) {
    const at = head.index + head[0].length
    return `${html.slice(0, at)}\n${block}${html.slice(at)}`
  }
  const htmlTag = /<html[^>]*>/i.exec(html)
  if (htmlTag) {
    const at = htmlTag.index + htmlTag[0].length
    return `${html.slice(0, at)}\n<head>\n${block}\n</head>${html.slice(at)}`
  }
  return `<head>\n${block}\n</head>\n${html}`
}

/** 插到正文最前面(body 之内、首个标题之前),可见声明必须在正文顶部才有效 */
function insertTopOfBody(html: string, block: string): string {
  const body = /<body[^>]*>/i.exec(html)
  if (body) {
    const at = body.index + body[0].length
    return `${html.slice(0, at)}\n${block}${html.slice(at)}`
  }
  const heading = /<h1[\s>]/i.exec(html)
  if (heading) return `${html.slice(0, heading.index)}${block}\n${html.slice(heading.index)}`
  return `${block}\n${html}`
}

/**
 * 把 AI 披露标记注入到要对外发出的 HTML。
 *
 * 幂等:内容里已经有 `name="ai-generated"`(可见声明则是 data-ai-disclosure)时
 * 原样返回,只报告 applied —— 否则「草稿→正式」二次发布会叠出两份标记。
 */
export function injectAiDisclosure(
  html: string,
  mode: AiDisclosureMode,
  ctx: DisclosureContext = {},
): DisclosureResult {
  const source = html ?? ''
  if (mode === 'none') {
    return { html: source, applied: 'none', markers: [], alreadyMarked: false }
  }

  const alreadyMarked = mode === 'visible' ? VISIBLE_RE.test(source) || META_RE.test(source) : META_RE.test(source)
  if (alreadyMarked) {
    return { html: source, applied: mode, markers: ['already-marked'], alreadyMarked: true }
  }

  const meta = metaBlock(ctx)
  let out = source
  let markers: string[] = []

  if (mode === 'meta' || mode === 'visible') {
    out = insertInHead(out, meta.html)
    markers = markers.concat(meta.markers)
  }
  if (mode === 'jsonld') {
    out = insertInHead(out, jsonLdBlock(ctx))
    markers.push('jsonld:CreativeWork')
  }
  if (mode === 'visible') {
    out = insertTopOfBody(out, visibleBlock(ctx))
    markers.push('visible:disclosure-paragraph')
  }

  return { html: out, applied: mode, markers, alreadyMarked: false }
}
