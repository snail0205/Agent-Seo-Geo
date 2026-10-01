/**
 * 异步任务类型白名单。
 *
 * 只有这里列出的类型才有 worker handler —— 接口据此在入队前就返回 400,
 * 而不是让任务先入队、再在 worker 里以「unknown task type」失败(那样用户会
 * 看到一个永远不动的 queued 任务)。
 *
 * 与 worker 的关系:新增类型时必须同时在 src/worker/worker.service.ts 的 dispatch
 * 里加 case,否则任务会入队成功却在执行时报「未知任务类型」。
 * scripts/verify-async-coverage.mjs 会逐类型核对"白名单 ⇄ handler"的一致性,
 * 漏一个就红。
 */
export const QUEUE_TASK_TYPES = [
  // 内容生成链路
  'article_generate',
  'outline_generate',
  'article_outline_regen',
  'article_stage_regen',
  'article_pick',
  'article_compare',
  'geo_enhance',
  // 研究与采集
  'keyword_expand',
  'keyword_analyze',
  'serp_search',
  'rag_index',
  // 审计
  'page_audit',
  'audit_rewrite',
  // 竞品与外链
  'competitor_analyze',
  'competitor_analyze_all',
  'competitor_gap',
  'backlink_check',
] as const

export type QueueTaskType = (typeof QUEUE_TASK_TYPES)[number]

export const QUEUE_TASK_LABELS: Record<string, string> = {
  article_generate: '文章生成',
  outline_generate: '大纲生成',
  article_outline_regen: '大纲重做',
  article_stage_regen: '章节重生成',
  article_pick: '采纳对比版本',
  article_compare: '多模型对比',
  geo_enhance: 'GEO 增强',
  keyword_expand: '关键词扩展',
  keyword_analyze: '关键词分析',
  serp_search: 'SERP 检索',
  rag_index: 'RAG 入库',
  page_audit: '站内页面审计',
  audit_rewrite: 'SEO 改写建议',
  competitor_analyze: '竞品分析',
  competitor_analyze_all: '竞品批量分析',
  competitor_gap: '内容缺口分析',
  backlink_check: '外链批量检查',
}

export function isQueueTaskType(value: string): value is QueueTaskType {
  return (QUEUE_TASK_TYPES as readonly string[]).includes(value)
}
