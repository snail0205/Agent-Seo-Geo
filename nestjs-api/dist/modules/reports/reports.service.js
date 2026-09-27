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
exports.ReportsService = exports.BACKLINK_STATUS_LABELS = exports.TASK_TYPE_LABELS = exports.INTENT_LABELS = exports.ARTICLE_STATUS_LABELS = exports.MIN_P95_SAMPLES = exports.REPORT_FORMATS = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const ai_disclosure_1 = require("../../common/ai-disclosure");
const projects_service_1 = require("../projects/projects.service");
exports.REPORT_FORMATS = ['json', 'markdown', 'csv'];
exports.MIN_P95_SAMPLES = 20;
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
    constructor(articles, keywords, audits, citations, backlinks, tasks, revisions, records, projects) {
        this.articles = articles;
        this.keywords = keywords;
        this.audits = audits;
        this.citations = citations;
        this.backlinks = backlinks;
        this.tasks = tasks;
        this.revisions = revisions;
        this.records = records;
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
            'k.source',
            'k.createdAt',
        ])
            .where('k.project_id = :pid', { pid });
        if (since)
            kqb.andWhere('k.created_at >= :since', { since });
        const keywordRows = await kqb.getMany();
        const clusters = new Set(keywordRows.map((k) => k.clusterName).filter((c) => !!c));
        const serpGrounded = keywordRows.filter((k) => k.source === 'serp').length;
        const serpGroundedRatio = keywordRows.length ? Math.round((1000 * serpGrounded) / keywordRows.length) / 10 : null;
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
                serpGrounded,
                serpGroundedRatio,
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
    async kpi(projectId, days) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const pid = project.id;
        const since = this.sinceDate(days);
        const [keywordExpand, outline, article, audit, seoPass, humanEdit] = await Promise.all([
            this.timingMetric({
                key: 'keyword_expand_ms',
                name: '关键词扩展耗时',
                taskType: 'keyword_expand',
                targetMs: 15000,
                pid,
                since,
            }),
            this.timingMetric({
                key: 'outline_ms',
                name: '大纲生成耗时(含 RAG 检索)',
                taskType: 'outline_generate',
                targetMs: 20000,
                pid,
                since,
            }),
            this.timingMetric({
                key: 'article_ms',
                name: '文章生成耗时',
                taskType: 'article_generate',
                targetMs: 90000,
                pid,
                since,
            }),
            this.timingMetric({
                key: 'audit_ms',
                name: '单页站内审计耗时',
                taskType: 'page_audit',
                targetMs: 10000,
                pid,
                since,
            }),
            this.seoPassMetric(pid, since),
            this.humanEditMetric(pid, since),
        ]);
        const lengthRows = (await this.tasks.query(`SELECT count(*)::int AS n, avg((output_json->>'html_chars')::numeric) AS avg_chars
         FROM ai_tasks
        WHERE task_type = 'article_generate'
          AND status = 'completed'
          AND output_json ? 'html_chars'
          AND input_json->>'project_id' = $1`, [String(pid)]));
        const avgChars = lengthRows[0]?.avg_chars == null ? null : Math.round(Number(lengthRows[0].avg_chars));
        article.details = {
            ...article.details,
            avgHtmlChars: avgChars,
            lengthNote: avgChars == null
                ? '无带长度样本'
                : `样本平均 HTML 长度 ${avgChars} 字符(含标签,与 PRD 的「2000 字」不是同一计量,仅作参考);` +
                    (avgChars < 3000 ? '样本偏短,耗时数字偏乐观' : '样本长度充足'),
        };
        const metrics = [keywordExpand, outline, article, audit, seoPass, humanEdit];
        const pass = metrics.filter((m) => m.status === 'pass').length;
        const fail = metrics.filter((m) => m.status === 'fail').length;
        const insufficient = metrics.filter((m) => m.status === 'insufficient_data').length;
        const [lowConfidence, disclosureCoverage, trustReasons, disclosures] = await Promise.all([
            this.lowConfidenceMetric(pid, since),
            this.disclosureCoverageMetric(pid, since),
            this.trustReasonBreakdown(pid, since),
            this.disclosureBreakdown(pid, since),
        ]);
        return {
            generatedAt: new Date().toISOString(),
            days: since ? (days ?? null) : null,
            project: { id: project.id, name: project.name },
            overall: {
                total: metrics.length,
                pass,
                fail,
                insufficient,
                verdict: fail > 0 ? 'fail' : insufficient > 0 ? 'incomplete' : 'pass',
            },
            metrics,
            compliance: {
                metrics: [lowConfidence, disclosureCoverage],
                trustReasons,
                disclosures,
            },
        };
    }
    async lowConfidenceMetric(pid, since) {
        const params = [pid, ai_disclosure_1.LOW_CONFIDENCE_THRESHOLD];
        let where = `project_id = $1 AND confidence IS NOT NULL`;
        if (since) {
            params.push(since);
            where += ` AND created_at >= $${params.length}`;
        }
        const rows = (await this.articles.query(`SELECT count(*)::int AS scored,
              count(*) FILTER (WHERE confidence <= $2)::int AS low,
              count(*) FILTER (WHERE ai_generated)::int AS ai_generated,
              count(*) FILTER (WHERE confidence_adjusted_at IS NOT NULL)::int AS human_adjusted
         FROM articles WHERE ${where}`, params));
        const scored = Number(rows[0]?.scored ?? 0);
        const low = Number(rows[0]?.low ?? 0);
        const aiGenerated = Number(rows[0]?.ai_generated ?? 0);
        const humanAdjusted = Number(rows[0]?.human_adjusted ?? 0);
        const rate = scored ? Math.round((1000 * low) / scored) / 10 : null;
        const unscored = Number((await this.articles.query(`SELECT count(*)::int AS n FROM articles WHERE project_id = $1 AND confidence IS NULL`, [pid]))[0]?.n ?? 0);
        return {
            key: 'low_confidence_rate',
            name: '低可信度内容占比',
            target: '< 30%',
            comparator: 'lt',
            threshold: 30,
            unit: 'percent',
            actual: rate,
            status: scored === 0 || rate == null ? 'insufficient_data' : rate < 30 ? 'pass' : 'fail',
            samples: scored,
            basis: `已评分文章 ${scored} 篇中低可信度(≤${ai_disclosure_1.LOW_CONFIDENCE_THRESHOLD} 分)${low} 篇(${rate ?? '—'}%);` +
                `其中 AI 生成 ${aiGenerated} 篇,经人工修正过可信度的 ${humanAdjusted} 篇` +
                (unscored > 0 ? `;另有 ${unscored} 篇历史文章没有可信度分(改动前生成),未计入分母` : ''),
            details: { scored, lowConfidence: low, aiGenerated, humanAdjusted, unscored },
        };
    }
    async disclosureCoverageMetric(pid, since) {
        const params = [pid];
        let where = `a.project_id = $1 AND a.ai_generated AND a.published_at IS NOT NULL`;
        if (since) {
            params.push(since);
            where += ` AND a.created_at >= $${params.length}`;
        }
        const rows = (await this.articles.query(`SELECT count(*)::int AS published,
              count(*) FILTER (
                WHERE (a.ai_disclosure IS NOT NULL AND a.ai_disclosure <> 'none')
                   OR EXISTS (
                        SELECT 1 FROM cms_publish_records r
                         WHERE r.article_id = a.id
                           AND r.status = 'success'
                           AND r.disclosure IS NOT NULL
                           AND r.disclosure <> 'none'
                      )
              )::int AS disclosed,
              count(*) FILTER (
                WHERE a.ai_disclosure IS NOT NULL AND a.ai_disclosure <> 'none'
              )::int AS disclosed_by_snapshot
         FROM articles a
        WHERE ${where}`, params));
        const published = Number(rows[0]?.published ?? 0);
        const disclosed = Number(rows[0]?.disclosed ?? 0);
        const bySnapshot = Number(rows[0]?.disclosed_by_snapshot ?? 0);
        const rate = published ? Math.round((1000 * disclosed) / published) / 10 : null;
        const unresolved = published - disclosed;
        return {
            key: 'ai_disclosure_coverage',
            name: '发布披露覆盖率(AI 内容)',
            target: '≥ 100%',
            comparator: 'gte',
            threshold: 100,
            unit: 'percent',
            actual: rate,
            status: published === 0 || rate == null ? 'insufficient_data' : rate >= 100 ? 'pass' : 'fail',
            samples: published,
            basis: published === 0
                ? '还没有已对外发布的 AI 生成文章,披露覆盖率无法判定'
                : `已对外发布的 AI 生成文章 ${published} 篇中带披露标记的 ${disclosed} 篇(${rate}%);` +
                    `其中站内发布快照 ${bySnapshot} 篇` +
                    (unresolved > 0 ? `;有 ${unresolved} 篇从未带披露发布过,建议重新发布一次` : ''),
            details: {
                publishedArticles: published,
                disclosedArticles: disclosed,
                publishedWithoutDisclosure: unresolved,
                disclosedByArticleSnapshot: bySnapshot,
            },
        };
    }
    async trustReasonBreakdown(pid, since) {
        const params = [pid];
        let where = `project_id = $1 AND confidence_reasons IS NOT NULL`;
        if (since) {
            params.push(since);
            where += ` AND created_at >= $${params.length}`;
        }
        const rows = (await this.articles.query(`SELECT reason->>'code' AS code,
              count(*)::int AS n,
              min(reason->>'detail') AS sample
         FROM articles, jsonb_array_elements(confidence_reasons) AS reason
        WHERE ${where}
        GROUP BY 1 ORDER BY n DESC`, params));
        const LABELS = {
            rag_empty: '检索无命中(降级生成)',
            rag_unverified: '检索结果未知(人工挑版本)',
            rag_disabled: '未启用 RAG',
            degraded_stage: '生成阶段降级',
            model_fallback: '模型回退',
        };
        return rows.map((r) => ({
            key: r.code ?? 'unknown',
            label: LABELS[r.code ?? ''] ?? r.code ?? '未知原因',
            count: Number(r.n ?? 0),
        }));
    }
    async disclosureBreakdown(pid, since) {
        const params = [pid];
        let where = `r.project_id = $1 AND r.status = 'success'`;
        if (since) {
            params.push(since);
            where += ` AND r.created_at >= $${params.length}`;
        }
        const rows = (await this.records.query(`SELECT coalesce(r.disclosure, 'none') AS mode, count(*)::int AS n
         FROM cms_publish_records r
        WHERE ${where}
        GROUP BY 1 ORDER BY n DESC`, params));
        const LABELS = {
            none: '未标注',
            meta: 'HTML meta',
            jsonld: 'JSON-LD',
            visible: '可见声明',
            already: '已存在标记(跳过注入)',
        };
        return rows.map((r) => ({ key: r.mode, label: LABELS[r.mode] ?? r.mode, count: Number(r.n ?? 0) }));
    }
    async timingMetric(input) {
        const params = [input.taskType, String(input.pid)];
        let sql = `
      SELECT count(*)::int AS n,
             avg(duration_ms) AS avg_ms,
             percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms) AS p50_ms,
             percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95_ms,
             -- 同步任务用应用时钟写 started_at、由 DB 写 created_at,两者有毫秒级时钟差,
             -- 会算出 -1ms 这种不可能的排队时长,这里夹到 0
             avg(GREATEST(EXTRACT(EPOCH FROM (started_at - created_at)) * 1000, 0)) AS avg_queue_ms
        FROM ai_tasks
       WHERE task_type = $1
         AND status = 'completed'
         AND duration_ms IS NOT NULL
         AND input_json->>'project_id' = $2`;
        if (input.since) {
            params.push(input.since);
            sql += ` AND created_at >= $${params.length}`;
        }
        const rows = (await this.tasks.query(sql, params));
        const row = rows[0] ?? { n: 0, avg_ms: null, p50_ms: null, p95_ms: null, avg_queue_ms: null };
        const n = Number(row.n ?? 0);
        const avgMs = row.avg_ms == null ? null : Math.round(Number(row.avg_ms));
        const p50Ms = row.p50_ms == null ? null : Math.round(Number(row.p50_ms));
        const p95Ms = row.p95_ms == null ? null : Math.round(Number(row.p95_ms));
        const avgQueueMs = row.avg_queue_ms == null ? null : Math.round(Number(row.avg_queue_ms));
        const p95Reliable = n >= exports.MIN_P95_SAMPLES;
        return {
            key: input.key,
            name: input.name,
            target: `< ${Math.round(input.targetMs / 1000)}s`,
            comparator: 'lt',
            threshold: input.targetMs,
            unit: 'ms',
            actual: avgMs,
            status: n === 0 || avgMs == null ? 'insufficient_data' : avgMs < input.targetMs ? 'pass' : 'fail',
            samples: n,
            basis: `已完成任务 ${n} 次的 duration_ms:均值 ${avgMs ?? '—'}ms(判定口径)、` +
                `中位数 ${p50Ms ?? '—'}ms、p95 ${p95Ms ?? '—'}ms;平均排队 ${avgQueueMs ?? '—'}ms`,
            details: {
                avgMs,
                p50Ms,
                p95Ms,
                avgQueueMs,
                taskType: input.taskType,
                p95Reliable,
                minSamplesForP95: exports.MIN_P95_SAMPLES,
                tailNote: p95Ms == null || p95Ms < input.targetMs
                    ? null
                    : p95Reliable
                        ? `p95=${p95Ms}ms 已超过目标 ${Math.round(input.targetMs / 1000)}s,均值通过主要由大量短样本拉低`
                        : `观测到慢样本 p95=${p95Ms}ms(超目标),但样本仅 ${n} 个(<${exports.MIN_P95_SAMPLES}),` +
                            `单个慢样本即可抬高 p95,尚不能判定长尾系统性超标`,
            },
        };
    }
    async seoPassMetric(pid, since) {
        const params = [pid];
        let sql = `SELECT count(*) FILTER (WHERE seo_score IS NOT NULL)::int AS scored,
                      count(*) FILTER (WHERE seo_score >= 80)::int AS passed
                 FROM articles WHERE project_id = $1`;
        if (since) {
            params.push(since);
            sql += ` AND created_at >= $${params.length}`;
        }
        const rows = (await this.articles.query(sql, params));
        const scored = Number(rows[0]?.scored ?? 0);
        const passed = Number(rows[0]?.passed ?? 0);
        const rate = scored ? Math.round((1000 * passed) / scored) / 10 : null;
        return {
            key: 'seo_pass_rate',
            name: 'SEO 自检通过率',
            target: '≥ 80%',
            comparator: 'gte',
            threshold: 80,
            unit: 'percent',
            actual: rate,
            status: scored === 0 || rate == null ? 'insufficient_data' : rate >= 80 ? 'pass' : 'fail',
            samples: scored,
            basis: `有 SEO 自检分数的文章 ${scored} 篇中 ≥80 分的 ${passed} 篇(${rate ?? '—'}%)`,
            details: { scored, passed },
        };
    }
    async humanEditMetric(pid, since) {
        const params = [pid];
        let articleWhere = `a.project_id = $1`;
        if (since) {
            params.push(since);
            articleWhere += ` AND a.created_at >= $${params.length}`;
        }
        const baseRows = (await this.articles.query(`SELECT count(*)::int AS articles,
              coalesce(sum(jsonb_array_length(coalesce(outline_json->'sections', '[]'::jsonb))), 0)::int AS sections
         FROM articles a WHERE ${articleWhere}`, params));
        const articles = Number(baseRows[0]?.articles ?? 0);
        const sections = Number(baseRows[0]?.sections ?? 0);
        const revisionRows = (await this.revisions.query(`SELECT
         count(DISTINCT (r.article_id, r.stage_key)) FILTER (WHERE r.kind = 'stage_regen')::int AS rewritten_sections,
         count(*) FILTER (WHERE r.kind = 'manual_html')::int AS manual_html,
         count(*) FILTER (WHERE r.kind = 'status_reject')::int AS rejected
       FROM article_revisions r
       JOIN articles a ON a.id = r.article_id
      WHERE ${articleWhere}`, params));
        const rewritten = Number(revisionRows[0]?.rewritten_sections ?? 0);
        const manualHtml = Number(revisionRows[0]?.manual_html ?? 0);
        const rejected = Number(revisionRows[0]?.rejected ?? 0);
        const rate = sections ? Math.round((1000 * rewritten) / sections) / 10 : null;
        return {
            key: 'human_edit_rate',
            name: '人工修改比例(段落改写)',
            target: '< 30%',
            comparator: 'lt',
            threshold: 30,
            unit: 'percent',
            actual: rate,
            status: sections === 0 || rate == null ? 'insufficient_data' : rate < 30 ? 'pass' : 'fail',
            samples: sections,
            basis: `${articles} 篇文章共 ${sections} 个章节,被人工重写 ${rewritten} 段(${rate ?? '—'}%);整篇提交 ${manualHtml} 次、审核驳回 ${rejected} 次(不计入本比例)`,
            details: { articles, sections, rewrittenSections: rewritten, manualHtmlSubmits: manualHtml, rejections: rejected },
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
    __param(6, (0, typeorm_1.InjectRepository)(entities_1.ArticleRevision)),
    __param(7, (0, typeorm_1.InjectRepository)(entities_1.CmsPublishRecord)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        projects_service_1.ProjectsService])
], ReportsService);
//# sourceMappingURL=reports.service.js.map