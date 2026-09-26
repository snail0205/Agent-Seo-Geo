"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QUEUE_TASK_LABELS = exports.QUEUE_TASK_TYPES = void 0;
exports.isQueueTaskType = isQueueTaskType;
exports.QUEUE_TASK_TYPES = [
    'article_generate',
    'outline_generate',
    'keyword_expand',
    'rag_index',
    'serp_search',
    'geo_enhance',
    'article_compare',
    'competitor_analyze_all',
    'backlink_check',
];
exports.QUEUE_TASK_LABELS = {
    article_generate: '文章生成',
    outline_generate: '大纲生成',
    rag_index: 'RAG 入库',
    serp_search: 'SERP 检索',
    keyword_expand: '关键词扩展',
    geo_enhance: 'GEO 增强',
    article_compare: '多模型对比',
    competitor_analyze_all: '竞品批量分析',
    backlink_check: '外链批量检查',
};
function isQueueTaskType(value) {
    return exports.QUEUE_TASK_TYPES.includes(value);
}
//# sourceMappingURL=task-types.js.map