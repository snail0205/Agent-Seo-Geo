"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.QUEUE_TASK_LABELS = exports.QUEUE_TASK_TYPES = void 0;
exports.isQueueTaskType = isQueueTaskType;
exports.QUEUE_TASK_TYPES = [
    'article_generate',
    'outline_generate',
    'article_outline_regen',
    'article_stage_regen',
    'article_pick',
    'article_compare',
    'geo_enhance',
    'keyword_expand',
    'keyword_analyze',
    'serp_search',
    'rag_index',
    'page_audit',
    'audit_rewrite',
    'competitor_analyze',
    'competitor_analyze_all',
    'competitor_gap',
    'backlink_check',
];
exports.QUEUE_TASK_LABELS = {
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
};
function isQueueTaskType(value) {
    return exports.QUEUE_TASK_TYPES.includes(value);
}
//# sourceMappingURL=task-types.js.map