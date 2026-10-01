export declare const QUEUE_TASK_TYPES: readonly ["article_generate", "outline_generate", "article_outline_regen", "article_stage_regen", "article_pick", "article_compare", "geo_enhance", "keyword_expand", "keyword_analyze", "serp_search", "rag_index", "page_audit", "audit_rewrite", "competitor_analyze", "competitor_analyze_all", "competitor_gap", "backlink_check"];
export type QueueTaskType = (typeof QUEUE_TASK_TYPES)[number];
export declare const QUEUE_TASK_LABELS: Record<string, string>;
export declare function isQueueTaskType(value: string): value is QueueTaskType;
