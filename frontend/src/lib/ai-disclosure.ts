/**
 * 前端侧的 AI 披露与可信度常量(文章库、设置页、报告共用)。
 *
 * 与后端 `nestjs-api/src/common/ai-disclosure.ts` 一一对应。这两处必须一致,
 * 但前端不方便在运行时去拉这组常量,所以由 scripts/verify-ai-marking.mjs 断言
 * 「前端这份的取值与后端编译产物完全一致」—— 规则改了却忘了同步,校验会直接红。
 */
export const LOW_CONFIDENCE_THRESHOLD = 60

export const AI_DISCLOSURE_OPTIONS = [
  { value: "none", label: "不标注" },
  { value: "meta", label: "HTML meta 标记(机器可读)" },
  { value: "jsonld", label: "JSON-LD 结构化标记(机器可读)" },
  { value: "visible", label: "meta + 正文可见声明(人可读)" },
] as const

export type AiDisclosureMode = (typeof AI_DISCLOSURE_OPTIONS)[number]["value"]

export const AI_DISCLOSURE_LABELS: Record<string, string> = AI_DISCLOSURE_OPTIONS.reduce<
  Record<string, string>
>((acc, o) => {
  acc[o.value] = o.label
  return acc
}, {})

/** 默认披露方式:与后端 DEFAULT_AI_DISCLOSURE 保持一致(合规优先) */
export const DEFAULT_AI_DISCLOSURE: AiDisclosureMode = "meta"

export interface TrustReason {
  code: string
  detail: string
  penalty: number
}

export function isLowConfidence(confidence: number | null | undefined): boolean {
  return confidence != null && Number(confidence) <= LOW_CONFIDENCE_THRESHOLD
}
