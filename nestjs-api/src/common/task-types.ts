/**
 * 异步任务类型白名单。
 *
 * 只有这里列出的类型才有 worker handler —— 接口据此在入队前就返回 400,
 * 而不是让任务先入队、再在 worker 里以「unknown task type」失败(那样用户会
 * 看到一个永远不动的 queued 任务)。
 */
export const QUEUE_TASK_TYPES = [
  'article_generate',
  'outline_generate',
  'keyword_expand',
  'rag_index',
  'serp_search',
  'geo_enhance',
  'article_compare',
  'competitor_analyze_all',
  'backlink_check',
] as const

export type QueueTaskType = (typeof QUEUE_TASK_TYPES)[number]

export const QUEUE_TASK_LABELS: Record<string, string> = {
  article_generate: '文章生成',
  outline_generate: '大纲生成',
  rag_index: 'RAG 入库',
  serp_search: 'SERP 检索',
  keyword_expand: '关键词扩展',
  geo_enhance: 'GEO 增强',
  article_compare: '多模型对比',
  competitor_analyze_all: '竞品批量分析',
  backlink_check: '外链批量检查',
}

export function isQueueTaskType(value: string): value is QueueTaskType {
  return (QUEUE_TASK_TYPES as readonly string[]).includes(value)
}
