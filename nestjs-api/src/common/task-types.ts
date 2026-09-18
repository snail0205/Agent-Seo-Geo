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
] as const

export type QueueTaskType = (typeof QUEUE_TASK_TYPES)[number]

export const QUEUE_TASK_LABELS: Record<string, string> = {
  article_generate: '文章生成',
  outline_generate: '大纲生成',
  rag_index: 'RAG 入库',
  serp_search: 'SERP 检索',
  keyword_expand: '关键词扩展',
}

export function isQueueTaskType(value: string): value is QueueTaskType {
  return (QUEUE_TASK_TYPES as readonly string[]).includes(value)
}
