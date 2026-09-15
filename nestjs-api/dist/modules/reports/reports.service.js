"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ReportsService = exports.BACKLINK_STATUS_LABELS = exports.TASK_TYPE_LABELS = exports.INTENT_LABELS = exports.ARTICLE_STATUS_LABELS = exports.REPORT_FORMATS = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const projects_service_1 = require("../projects/projects.service");
exports.REPORT_FORMATS = ['json', 'markdown', 'csv'];
exports.ARTICLE_STATUS_LABELS = {
    draft: '草稿',
    pending_review: '待审核',
    in_review: '待审核',
    approved: '已通过',
    rejected: '已驳回',
    published: '已发布',
};
exports.INTENT_LABELS = {
    informational: '信息型',
    transactional: '交易型',
    navigational: '导航型',
    commercial: '商业调研型',
};
exports.TASK_TYPE_LABELS = {
    keyword_research: '关键词研究',
    keyword_expand: '关键词扩展',
    keyword_analyze: '关键词分析',
    outline_generate: '大纲生成',
    article_generate: '文章生成',
    article_stage_regen: '分段重写',
    page_audit: '站内审计',
    rag_index: 'RAG 入库',
    rag_search: 'RAG 检索',
    article_compare: '多模型对比',
    article_pick: '文章采纳',
    geo_enhance: 'GEO 增强',
    audit_rewrite: 'SEO 改写建议',
};
exports.BACKLINK_STATUS_LABELS = {
    live: '存活',
    lost: '丢失',
    pending: '待检测',
    nofollow: 'nofollow',
};
const GEO_CHECK_ORDER = ['answer_block', 'list_structure', 'table_structure', 'faq_structure', 'schema_jsonld'];
const GEO_CHECK_LABELS = {
    answer_block: '直接答案块',
    list_structure: '列表结构',
    table_structure: '表格结构',
    faq_structure: 'FAQ 结构',
    schema_jsonld: 'JSON-LD Schema',
};
let ReportsService = class ReportsService {
    constructor(articles, keywords, audits, citations, backlinks, tasks, projects) {
        this.articles = articles;
        this.keywords = keywords;
        this.audits = audits;
        this.citations = citations;
        this.backlinks = backlinks;
        this.tasks = tasks;
        this.projects = projects;
    }
    sinceDate(days) {
        if (!days || !Number.isFinite(days) || days <= 0)
            return null;
        return new Date(Date.now() - days * 86400000);
    }
    countBy(rows, key, labels) {
        const map = new Map();
        for (const r of rows) {
            const k = key(r);
            map.set(k, (map.get(k) ?? 0) + 1);
        }
        return [...map.entries()]
            .map(([k, count]) => ({ key: k, label: labels[k] ?? k, count }))
            .sort((a, b) => b.count - a.count);
    }
    async summary(projectId, days) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const pid = project.id;
        const since = this.sinceDate(days);
        const aqb = this.articles
            .createQueryBuilder('a')
            .select(['a.id', 'a.status', 'a.seoScore', 'a.modelProvider', 'a.modelName', 'a.createdAt'])
            .where('a.project_id = :pid', { pid });
        if (since)
            aqb.andWhere('a.created_at >= :since', { since });
        const articleRows = await aqb.getMany();
        const scored = articleRows.filter((a) => a.seoScore != null);
        const avgSeoScore = scored.length
            ? Math.round(scored.reduce((s, a) => s + (a.seoScore ?? 0), 0) / scored.length)
            : 0;
        const modelMap = new Map();
        for (const a of articleRows) {
            if (!a.modelName)
                continue;
            const key = `${a.modelProvider || 'unknown'}/${a.modelName}`;
            modelMap.set(key, (modelMap.get(key) ?? 0) + 1);
        }
        const kqb = this.keywords
            .createQueryBuilder('k')
            .select([
            'k.id',
            'k.keyword',
            'k.intent',
            'k.clusterName',
            'k.priorityScore',
            'k.searchVolume',
            'k.createdAt',
        ])
            .where('k.project_id = :pid', { pid });
        if (since)
            kqb.andWhere('k.created_at >= :since', { since });
        const keywordRows = await kqb.getMany();
        const clusters = new Set(keywordRows.map((k) => k.clusterName).filter((c) => !!c));
        const rqb = this.audits
            .createQueryBuilder('r')
            .select(['r.id', 'r.url', 'r.score', 'r.geoScore', 'r.resultJson', 'r.createdAt'])
            .where('r.project_id = :pid', { pid });
        if (since)
            rqb.andWhere('r.created_at >= :since', { since });
        const auditRows = await rqb.getMany();
        const geoItems = auditRows
            .map((r) => ({ geo: (r.resultJson?.geo ?? null) }))
            .filter((x) => !!x.geo && Array.isArray(x.geo.checks));
        const geoScores = geoItems.map((x) => x.geo.score);
        const auditScores = auditRows.map((r) => r.score);
        const checks = GEO_CHECK_ORDER.map((label) => {
            let total = 0;
            let passed = 0;
            for (const { geo } of geoItems) {
                const c = geo.checks.find((x) => x.label === label);
                if (!c)
                    continue;
                total += 1;
                if (c.ok)
                    passed += 1;
            }
            return {
                label,
                labelText: GEO_CHECK_LABELS[label] ?? label,
                passed,
                total,
                rate: total ? Math.round((100 * passed) / total) : 0,
            };
        });
        const coverage = checks.length
            ? Math.round(checks.reduce((s, c) => s + c.rate, 0) / checks.length)
            : 0;
        const cqb = this.citations
            .createQueryBuilder('c')
            .select(['c.id', 'c.source', 'c.status', 'c.createdAt'])
            .where('c.project_id = :pid', { pid });
        if (since)
            cqb.andWhere('c.created_at >= :since', { since });
        const citationRows = await cqb.getMany();
        let citedVisible = 0;
        let citedMissing = 0;
        const sourceMap = new Map();
        for (const c of citationRows) {
            const entry = sourceMap.get(c.source) ?? { total: 0, visible: 0 };
            entry.total += 1;
            if (c.status === 'missing')
                citedMissing += 1;
            else {
                citedVisible += 1;
                entry.visible += 1;
            }
            sourceMap.set(c.source, entry);
        }
        const citationTotal = citationRows.length;
        const bqb = this.backlinks
            .createQueryBuilder('b')
            .select(['b.id', 'b.status', 'b.referringDomain', 'b.createdAt'])
            .where('b.project_id = :pid', { pid });
        if (since)
            bqb.andWhere('b.created_at >= :since', { since });
        const backlinkRows = await bqb.getMany();
        let blLive = 0;
        let blLost = 0;
        let blPending = 0;
        let blNofollow = 0;
        const domainMap = new Map();
        for (const b of backlinkRows) {
            if (b.status === 'live')
                blLive += 1;
            else if (b.status === 'lost')
                blLost += 1;
            else if (b.status === 'nofollow')
                blNofollow += 1;
            else
                blPending += 1;
            const d = (b.referringDomain || '').trim();
            if (d)
                domainMap.set(d, (domainMap.get(d) ?? 0) + 1);
        }
        const backlinkTotal = backlinkRows.length;
        const tqb = this.tasks
            .createQueryBuilder('t')
            .select(['t.id', 't.taskType', 't.status', 't.durationMs', 't.fallbackCount', 't.createdAt'])
            .where("t.input_json->>'project_id' = :pid", { pid: String(pid) });
        if (since)
            tqb.andWhere('t.created_at >= :since', { since });
        const taskRows = await tqb.getMany();
        let taskFailed = 0;
        let taskRunning = 0;
        let fallbackCount = 0;
        let durSum = 0;
        let durN = 0;
        const typeMap = new Map();
        for (const t of taskRows) {
            if (t.status === 'failed')
                taskFailed += 1;
            else if (t.status === 'running' || t.status === 'pending')
                taskRunning += 1;
            fallbackCount += t.fallbackCount || 0;
            if (t.durationMs != null) {
                durSum += t.durationMs;
                durN += 1;
            }
            const e = typeMap.get(t.taskType) ?? { total: 0, failed: 0, fallbackCount: 0, durSum: 0, durN: 0 };
            e.total += 1;
            if (t.status === 'failed')
                e.failed += 1;
            e.fallbackCount += t.fallbackCount || 0;
            if (t.durationMs != null) {
                e.durSum += t.durationMs;
                e.durN += 1;
            }
            typeMap.set(t.taskType, e);
        }
        return {
            generatedAt: new Date().toISOString(),
            days: since ? (days ?? null) : null,
            project: { id: project.id, name: project.name, domain: project.domain },
            content: {
                articles: articleRows.length,
                published: articleRows.filter((a) => a.status === 'published').length,
                avgSeoScore,
                seoScored: scored.length,
                byStatus: this.countBy(articleRows, (a) => a.status || 'draft', exports.ARTICLE_STATUS_LABELS),
                models: [...modelMap.entries()]
                    .map(([model, count]) => ({ model, count }))
                    .sort((a, b) => b.count - a.count)
                    .slice(0, 5),
            },
            keywords: {
                total: keywordRows.length,
                clusters: clusters.size,
                avgPriority: keywordRows.length
                    ? Math.round(keywordRows.reduce((s, k) => s + (k.priorityScore || 0), 0) / keywordRows.length)
                    : 0,
                avgVolume: keywordRows.length
                    ? Math.round(keywordRows.reduce((s, k) => s + (k.searchVolume || 0), 0) / keywordRows.length)
                    : 0,
                byIntent: this.countBy(keywordRows, (k) => k.intent || 'unknown', exports.INTENT_LABELS),
                topPriority: [...keywordRows]
                    .sort((a, b) => (b.priorityScore || 0) - (a.priorityScore || 0))
                    .slice(0, 5)
                    .map((k) => ({
                    keyword: k.keyword,
                    priorityScore: k.priorityScore,
                    intent: k.intent,
                    intentLabel: exports.INTENT_LABELS[k.intent || ''] ?? k.intent ?? '—',
                    searchVolume: k.searchVolume,
                })),
            },
            geo: {
                audits: auditRows.length,
                geoCovered: geoItems.length,
                avgGeoScore: geoScores.length
                    ? Math.round(geoScores.reduce((a, b) => a + b, 0) / geoScores.length)
                    : 0,
                avgSeoScore: auditScores.length
                    ? Math.round(auditScores.reduce((a, b) => a + b, 0) / auditScores.length)
                    : 0,
                best: geoScores.length ? Math.max(...geoScores) : null,
                worst: geoScores.length ? Math.min(...geoScores) : null,
                coverage,
                checks,
            },
            citations: {
                total: citationTotal,
                visible: citedVisible,
                missing: citedMissing,
                visibilityRate: citationTotal ? Math.round((100 * citedVisible) / citationTotal) : 0,
                bySource: [...sourceMap.entries()]
                    .map(([source, e]) => ({
                    source,
                    total: e.total,
                    visible: e.visible,
                    rate: e.total ? Math.round((100 * e.visible) / e.total) : 0,
                }))
                    .sort((a, b) => b.total - a.total),
            },
            backlinks: {
                total: backlinkTotal,
                live: blLive,
                lost: blLost,
                pending: blPending,
                nofollow: blNofollow,
                liveRate: backlinkTotal ? Math.round((100 * blLive) / backlinkTotal) : 0,
                topDomains: [...domainMap.entries()]
                    .map(([domain, count]) => ({ domain, count }))
                    .sort((a, b) => b.count - a.count)
                    .slice(0, 5),
            },
            tasks: {
                total: taskRows.length,
                failed: taskFailed,
                running: taskRunning,
                fallbackCount,
                avgDurationMs: durN ? Math.round(durSum / durN) : 0,
                byType: [...typeMap.entries()]
                    .map(([taskType, e]) => ({
                    taskType,
                    label: exports.TASK_TYPE_LABELS[taskType] ?? taskType,
                    total: e.total,
                    failed: e.failed,
                    fallbackCount: e.fallbackCount,
                    avgDurationMs: e.durN ? Math.round(e.durSum / e.durN) : 0,
                }))
                    .sort((a, b) => b.total - a.total),
            },
        };
    }
    async export(projectId, format, days) {
        if (!exports.REPORT_FORMATS.includes(format)) {
            throw new common_1.BadRequestException(`导出格式无效,应为 ${exports.REPORT_FORMATS.join(' / ')}`);
        }
        const data = await this.summary(projectId, days);
        const stamp = new Date().toISOString().slice(0, 10);
        const base = `seogeo-report-${data.project?.id ?? 0}-${stamp}`;
        if (format === 'json') {
            return {
                filename: `${base}.json`,
                contentType: 'application/json; charset=utf-8',
                content: JSON.stringify(data, null, 2),
            };
        }
        if (format === 'markdown') {
            return {
                filename: `${base}.md`,
                contentType: 'text/markdown; charset=utf-8',
                content: this.toMarkdown(data),
            };
        }
        return {
            filename: `${base}.csv`,
            contentType: 'text/csv; charset=utf-8',
            content: this.toCsv(data),
        };
    }
    toMarkdown(d) {
        const L = [];
        const table = (headers, rows) => {
            L.push(`| ${headers.join(' | ')} |`);
            L.push(`| ${headers.map(() => '---').join(' | ')} |`);
            for (const r of rows)
                L.push(`| ${r.map((c) => String(c)).join(' | ')} |`);
            L.push('');
        };
        L.push(`# SEO / GEO 报表 — ${d.project?.name ?? '未知项目'}`);
        L.push('');
        L.push(`- 项目域名: ${d.project?.domain ?? '—'}`);
        L.push(`- 生成时间: ${new Date(d.generatedAt).toLocaleString('zh-CN')}`);
        L.push(`- 统计区间: ${d.days ? `近 ${d.days} 天` : '全部'}`);
        L.push('');
        L.push('## 总览');
        L.push('');
        table(['指标', '数值'], [
            ['关键词', d.keywords.total],
            ['关键词聚类', d.keywords.clusters],
            ['文章', d.content.articles],
            ['已发布文章', d.content.published],
            ['平均 SEO 分', d.content.avgSeoScore],
            ['平均 GEO 分', d.geo.avgGeoScore],
            ['AI 引用可见率', `${d.citations.visibilityRate}%`],
            ['外链存活率', `${d.backlinks.liveRate}%`],
        ]);
        L.push('## 内容生产');
        L.push('');
        if (d.content.byStatus.length)
            table(['状态', '数量'], d.content.byStatus.map((s) => [s.label, s.count]));
        if (d.content.models.length)
            table(['模型', '生成数'], d.content.models.map((m) => [m.model, m.count]));
        L.push('## 关键词');
        L.push('');
        if (d.keywords.byIntent.length)
            table(['搜索意图', '数量'], d.keywords.byIntent.map((i) => [i.label, i.count]));
        if (d.keywords.topPriority.length) {
            table(['关键词', '优先级', '意图', '搜索量'], d.keywords.topPriority.map((k) => [k.keyword, k.priorityScore, k.intentLabel, k.searchVolume]));
        }
        L.push('## GEO 结构');
        L.push('');
        if (d.geo.geoCovered) {
            table(['结构检查', '通过', '样本', '通过率'], d.geo.checks.map((c) => [c.labelText, c.passed, c.total, `${c.rate}%`]));
        }
        else {
            L.push('_暂无带 GEO 数据的审计报告。_');
            L.push('');
        }
        L.push('## AI 引用可见性');
        L.push('');
        if (d.citations.bySource.length) {
            table(['来源', '记录', '被引用', '可见率'], d.citations.bySource.map((s) => [s.source, s.total, s.visible, `${s.rate}%`]));
        }
        else {
            L.push('_暂无引用记录。_');
            L.push('');
        }
        L.push('## 外链');
        L.push('');
        table(['存活', '丢失', '待检测', 'nofollow', '总数'], [[d.backlinks.live, d.backlinks.lost, d.backlinks.pending, d.backlinks.nofollow, d.backlinks.total]]);
        if (d.backlinks.topDomains.length) {
            table(['来源域名', '外链数'], d.backlinks.topDomains.map((x) => [x.domain, x.count]));
        }
        L.push('## 任务执行');
        L.push('');
        if (d.tasks.byType.length) {
            table(['任务类型', '总数', '失败', '回退', '平均耗时'], d.tasks.byType.map((t) => [t.label, t.total, t.failed, t.fallbackCount, `${(t.avgDurationMs / 1000).toFixed(1)}s`]));
        }
        else {
            L.push('_暂无任务记录。_');
            L.push('');
        }
        return L.join('\n');
    }
    toCsv(d) {
        const rows = [['section', 'metric', 'value', 'detail']];
        const add = (section, metric, value, detail = '') => rows.push([section, metric, String(value), detail]);
        add('项目', '项目名称', d.project?.name ?? '');
        add('项目', '域名', d.project?.domain ?? '');
        add('项目', '统计区间', d.days ? `近${d.days}天` : '全部');
        add('项目', '生成时间', d.generatedAt);
        add('总览', '关键词总数', d.keywords.total);
        add('总览', '关键词聚类', d.keywords.clusters);
        add('总览', '文章总数', d.content.articles);
        add('总览', '已发布文章', d.content.published);
        add('总览', '平均SEO分', d.content.avgSeoScore);
        add('总览', '平均GEO分', d.geo.avgGeoScore);
        add('总览', 'AI引用可见率%', d.citations.visibilityRate);
        add('总览', '外链存活率%', d.backlinks.liveRate);
        for (const s of d.content.byStatus)
            add('文章状态', s.label, s.count);
        for (const m of d.content.models)
            add('生成模型', m.model, m.count);
        for (const i of d.keywords.byIntent)
            add('关键词意图', i.label, i.count);
        for (const k of d.keywords.topPriority)
            add('高优先级关键词', k.keyword, k.priorityScore, `${k.intentLabel} / 量 ${k.searchVolume}`);
        for (const c of d.geo.checks)
            add('GEO结构', c.labelText, `${c.rate}%`, `${c.passed}/${c.total}`);
        for (const s of d.citations.bySource)
            add('AI引用来源', s.source, `${s.rate}%`, `${s.visible}/${s.total}`);
        add('外链', '存活', d.backlinks.live);
        add('外链', '丢失', d.backlinks.lost);
        add('外链', '待检测', d.backlinks.pending);
        add('外链', 'nofollow', d.backlinks.nofollow);
        for (const x of d.backlinks.topDomains)
            add('外链来源域名', x.domain, x.count);
        for (const t of d.tasks.byType)
            add('任务执行', t.label, t.total, `失败${t.failed} / 回退${t.fallbackCount} / 平均${(t.avgDurationMs / 1000).toFixed(1)}s`);
        add('任务执行', '总耗时均值(ms)', d.tasks.avgDurationMs);
        return rows.map((r) => r.map((c) => this.csvCell(c)).join(',')).join('\r\n');
    }
    csvCell(value) {
        const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
        return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    }
};
exports.ReportsService = ReportsService;
exports.ReportsService = ReportsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Article)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.Keyword)),
    __param(2, (0, typeorm_1.InjectRepository)(entities_1.AuditReport)),
    __param(3, (0, typeorm_1.InjectRepository)(entities_1.Citation)),
    __param(4, (0, typeorm_1.InjectRepository)(entities_1.Backlink)),
    __param(5, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        projects_service_1.ProjectsService])
], ReportsService);
//# sourceMappingURL=reports.service.js.map