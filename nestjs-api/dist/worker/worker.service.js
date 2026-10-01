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
var WorkerService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.WorkerService = void 0;
const common_1 = require("@nestjs/common");
const queue_service_1 = require("../common/queue.service");
const task_progress_service_1 = require("../common/task-progress.service");
const articles_service_1 = require("../modules/articles/articles.service");
const keywords_service_1 = require("../modules/keywords/keywords.service");
const serp_service_1 = require("../modules/serp/serp.service");
const competitors_service_1 = require("../modules/competitors/competitors.service");
const backlinks_service_1 = require("../modules/backlinks/backlinks.service");
const audits_service_1 = require("../modules/audits/audits.service");
const TERMINAL = ['completed', 'failed', 'pending_review', 'canceled'];
const NO_RETRY_TYPES = new Set(['competitor_analyze_all', 'backlink_check']);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let WorkerService = WorkerService_1 = class WorkerService {
    constructor(queue, progress, articles, keywords, serp, competitors, backlinks, audits) {
        this.queue = queue;
        this.progress = progress;
        this.articles = articles;
        this.keywords = keywords;
        this.serp = serp;
        this.competitors = competitors;
        this.backlinks = backlinks;
        this.audits = audits;
        this.logger = new common_1.Logger(WorkerService_1.name);
        this.workerId = process.env.WORKER_ID || 'worker-1';
        this.concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY || 2));
        this.maxAttempts = Math.max(1, Number(process.env.WORKER_MAX_ATTEMPTS || 2));
        this.leaseMs = Number(process.env.WORKER_LEASE_MS || 30 * 60 * 1000);
        this.sweepMs = Number(process.env.WORKER_SWEEP_MS || 60 * 1000);
        this.running = false;
        this.slots = [];
        this.sweeper = null;
    }
    async start() {
        if (this.running)
            return;
        this.running = true;
        const orphans = await this.queue.recoverOrphans(this.workerId);
        const { requeued, failed } = await this.settleOrphans(orphans);
        const reclaimed = await this.reclaim();
        this.logger.log(`worker ${this.workerId} 启动:并发 ${this.concurrency},最多尝试 ${this.maxAttempts} 次,` +
            `回收僵尸任务 ${reclaimed} 个,重启前在途 ${orphans.length} 个(重放 ${requeued} / 判失败 ${failed})`);
        this.logger.log(`批量类型不做整任务重试(条目级已收敛): ${[...NO_RETRY_TYPES].join(', ')}`);
        this.slots = Array.from({ length: this.concurrency }, (_, i) => this.loop(`${this.workerId}#${i + 1}`));
        this.sweeper = setInterval(() => {
            void this.reclaim().catch((e) => this.logger.warn(`僵尸任务巡检失败: ${e}`));
        }, this.sweepMs);
    }
    async stop() {
        if (!this.running)
            return;
        this.running = false;
        if (this.sweeper)
            clearInterval(this.sweeper);
        this.sweeper = null;
        await Promise.allSettled(this.slots);
        this.slots = [];
        this.logger.log(`worker ${this.workerId} 已停止`);
    }
    async onModuleDestroy() {
        await this.stop();
    }
    async reclaim() {
        const ids = await this.queue.reclaimStale(this.leaseMs, (taskId) => this.progress.isStillQueued(taskId));
        return ids.length;
    }
    async settleOrphans(ids) {
        let requeued = 0;
        let failed = 0;
        for (const taskId of ids) {
            const row = await this.progress.load(taskId);
            if (!row) {
                this.logger.warn(`重启回收:任务 ${taskId} 已不存在,丢弃`);
                continue;
            }
            if (row.status === 'queued' || row.status === 'pending') {
                await this.queue.enqueue(taskId);
                requeued += 1;
                continue;
            }
            if (row.status === 'running') {
                await this.progress.fail(taskId, `worker ${this.workerId} 重启导致任务中断(未自动重放,避免重复消耗算力);` +
                    `如需重跑请在任务中心重新发起`);
                failed += 1;
                this.logger.warn(`重启回收:任务 ${taskId} 执行中被中断,已标记失败`);
                continue;
            }
            this.logger.log(`重启回收:任务 ${taskId} 已是终态 ${row.status},丢弃`);
        }
        return { requeued, failed };
    }
    async loop(slot) {
        while (this.running) {
            try {
                await this.queue.heartbeat(this.workerId, `并发 ${this.concurrency}`);
                const taskId = await this.queue.claim(slot, 5);
                if (taskId == null)
                    continue;
                try {
                    await this.run(taskId, slot);
                }
                finally {
                    await this.queue.ack(slot, taskId);
                }
            }
            catch (e) {
                this.logger.warn(`worker ${slot} 循环异常: ${e instanceof Error ? e.message : e}`);
                await sleep(3000);
            }
        }
    }
    async run(taskId, slot) {
        const row = await this.progress.load(taskId);
        if (!row) {
            this.logger.warn(`队列中的任务 ${taskId} 在数据库中不存在,丢弃`);
            return;
        }
        if (TERMINAL.includes(row.status)) {
            this.logger.log(`任务 ${taskId} 已是终态 ${row.status},跳过`);
            return;
        }
        if (row.status === 'running') {
            this.logger.warn(`任务 ${taskId} 正在执行中,跳过以免重复消费`);
            return;
        }
        const payload = (row.inputJson ?? {});
        let lastError = null;
        const attempts = NO_RETRY_TYPES.has(row.taskType) ? 1 : this.maxAttempts;
        for (let attempt = 1; attempt <= attempts; attempt++) {
            try {
                if (attempt > 1)
                    this.logger.warn(`任务 ${taskId} 重试第 ${attempt} 次`);
                await this.progress.begin(taskId, attempt === 1 ? 'starting' : 'retry', attempt === 1 ? `worker ${slot} 开始执行` : `第 ${attempt} 次尝试(PRD 8.3 失败重试)`);
                await this.dispatch(row.taskType, taskId, payload);
                return;
            }
            catch (e) {
                lastError = e;
                this.logger.warn(`任务 ${taskId} 第 ${attempt} 次执行失败: ${e instanceof Error ? e.message : e}`);
                if (attempt < attempts)
                    await sleep(1000);
            }
        }
        if (attempts === 1 && this.maxAttempts > 1) {
            this.logger.warn(`任务 ${taskId}(${row.taskType})属于批量类型,不再整任务重试,已按失败落库`);
        }
        await this.progress.fail(taskId, lastError ?? '未知错误');
    }
    async dispatch(taskType, taskId, payload) {
        const args = { ...payload, task_id: taskId };
        switch (taskType) {
            case 'article_generate':
                await this.articles.generateArticle(args);
                return;
            case 'outline_generate':
                await this.articles.generateOutline(args);
                return;
            case 'keyword_expand':
                await this.keywords.expand(String(payload.seed ?? ''), Number(payload.count ?? 10), payload.project_id ? Number(payload.project_id) : undefined, taskId);
                return;
            case 'rag_index': {
                const urls = Array.isArray(payload.urls) ? payload.urls : [];
                if (urls.length > 0) {
                    await this.articles.ragIndex({
                        urls,
                        project_id: payload.project_id ? Number(payload.project_id) : undefined,
                        task_id: taskId,
                    });
                    return;
                }
                const text = typeof payload.text === 'string' ? payload.text : '';
                if (text.trim().length > 0) {
                    await this.articles.ragIndexText({
                        source_name: String(payload.source_name ?? 'untitled'),
                        text,
                        project_id: payload.project_id ? Number(payload.project_id) : undefined,
                        task_id: taskId,
                    });
                    return;
                }
                throw new Error('rag_index 需要 payload.urls 或 payload.source_name + payload.text');
            }
            case 'serp_search':
                await this.serp.search(String(payload.query ?? ''), Number(payload.limit ?? 10), payload.project_id ? Number(payload.project_id) : undefined, taskId);
                return;
            case 'geo_enhance':
                await this.articles.geoEnhance({
                    html: String(payload.html ?? ''),
                    url: payload.url ? String(payload.url) : undefined,
                    keyword: payload.keyword ? String(payload.keyword) : undefined,
                    provider: payload.provider ? String(payload.provider) : undefined,
                    model: payload.model ? String(payload.model) : undefined,
                    project_id: payload.project_id ? Number(payload.project_id) : undefined,
                    task_id: taskId,
                });
                return;
            case 'article_compare':
                await this.articles.compare({
                    keyword: String(payload.keyword ?? ''),
                    outline: (payload.outline ?? {}),
                    context_chunks: Array.isArray(payload.context_chunks) ? payload.context_chunks : [],
                    with_rag: !!payload.with_rag,
                    project_id: payload.project_id ? Number(payload.project_id) : undefined,
                    models: Array.isArray(payload.models) ? payload.models : [],
                    task_id: taskId,
                });
                return;
            case 'competitor_analyze_all':
                await this.competitors.analyzeAll(payload.project_id ? Number(payload.project_id) : undefined, Array.isArray(payload.ids) ? payload.ids : undefined, payload.keyword ? String(payload.keyword) : undefined, taskId);
                return;
            case 'backlink_check':
                await this.backlinks.check(Array.isArray(payload.ids) ? payload.ids : undefined, payload.project_id ? Number(payload.project_id) : undefined, taskId);
                return;
            case 'page_audit':
                await this.audits.run({
                    html: payload.html ? String(payload.html) : undefined,
                    url: payload.url ? String(payload.url) : undefined,
                    keyword: payload.keyword ? String(payload.keyword) : undefined,
                    project_id: payload.project_id ? Number(payload.project_id) : undefined,
                    task_id: taskId,
                });
                return;
            case 'audit_rewrite':
                await this.audits.rewrite({
                    html: payload.html ? String(payload.html) : undefined,
                    url: payload.url ? String(payload.url) : undefined,
                    keyword: payload.keyword ? String(payload.keyword) : undefined,
                    project_id: payload.project_id ? Number(payload.project_id) : undefined,
                    task_id: taskId,
                });
                return;
            case 'keyword_analyze':
                await this.keywords.analyze(payload.project_id ? Number(payload.project_id) : undefined, taskId);
                return;
            case 'competitor_analyze':
                await this.competitors.analyze(Number(payload.competitor_id), payload.keyword ? String(payload.keyword) : undefined, taskId);
                return;
            case 'competitor_gap':
                await this.competitors.gap({
                    ...payload,
                    project_id: payload.project_id ? Number(payload.project_id) : undefined,
                    task_id: taskId,
                });
                return;
            case 'article_outline_regen':
                await this.articles.regenerateOutlineForArticle(Number(payload.article_id), {
                    intent: payload.intent ? String(payload.intent) : undefined,
                    with_rag: !!payload.with_rag,
                    task_id: taskId,
                });
                return;
            case 'article_stage_regen':
                await this.articles.regenerateStage({
                    ...payload,
                    project_id: payload.project_id ? Number(payload.project_id) : undefined,
                    task_id: taskId,
                });
                return;
            case 'article_pick':
                await this.articles.pick({
                    ...payload,
                    project_id: payload.project_id ? Number(payload.project_id) : undefined,
                    task_id: taskId,
                });
                return;
            default:
                throw new Error(`未知任务类型: ${taskType}(worker 未实现对应 handler)`);
        }
    }
};
exports.WorkerService = WorkerService;
exports.WorkerService = WorkerService = WorkerService_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [queue_service_1.QueueService,
        task_progress_service_1.TaskProgressService,
        articles_service_1.ArticlesService,
        keywords_service_1.KeywordsService,
        serp_service_1.SerpService,
        competitors_service_1.CompetitorsService,
        backlinks_service_1.BacklinksService,
        audits_service_1.AuditsService])
], WorkerService);
//# sourceMappingURL=worker.service.js.map