export declare const QUEUE_TASK_TYPES: readonly ["article_generate", "outline_generate", "keyword_expand", "rag_index", "serp_search"];
export type QueueTaskType = (typeof QUEUE_TASK_TYPES)[number];
export declare const QUEUE_TASK_LABELS: Record<string, string>;
export declare function isQueueTaskType(value: string): value is QueueTaskType;
