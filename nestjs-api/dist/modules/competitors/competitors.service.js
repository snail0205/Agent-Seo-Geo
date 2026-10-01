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
exports.CompetitorsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const ai_client_service_1 = require("../../common/ai-client.service");
const task_progress_service_1 = require("../../common/task-progress.service");
const page_fetch_1 = require("../../common/page-fetch");
const projects_service_1 = require("../projects/projects.service");
let CompetitorsService = class CompetitorsService {
    constructor(competitors, tasks, ai, projects, progress) {
        this.competitors = competitors;
        this.tasks = tasks;
        this.ai = ai;
        this.projects = projects;
        this.progress = progress;
    }
    async list(projectId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const rows = await this.competitors.find({
            where: { project: { id: project.id } },
            order: { id: 'DESC' },
            take: 200,
        });
        return rows.map((r) => this.toClient(r));
    }
    async stats(projectId) {
        const rows = await this.list(projectId);
        const analyzed = rows.filter((r) => r.status === 'analyzed');
        const avg = (pick) => {
            const vals = analyzed.map(pick).filter((v) => typeof v === 'number');
            return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0;
        };
        return {
            total: rows.length,
            analyzed: analyzed.length,
            pending: rows.filter((r) => r.status === 'pending').length,
            failed: rows.filter((r) => r.status === 'failed').length,
            avgWordCount: avg((r) => r.wordCount),
            avgSeoScore: avg((r) => r.seoScore),
            avgGeoScore: avg((r) => r.geoScore),
            withTable: analyzed.filter((r) => r.tables > 0).length,
            withFaq: analyzed.filter((r) => r.hasFaq).length,
        };
    }
    async create(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        let parsed;
        try {
            parsed = new URL(dto.url);
        }
        catch {
            throw new common_1.BadRequestException('竞品 URL 无效');
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            throw new common_1.BadRequestException('仅支持 http/https 竞品 URL');
        }
        const existing = await this.competitors.findOne({
            where: { project: { id: project.id }, url: dto.url },
        });
        if (existing)
            throw new common_1.BadRequestException('该项目下已存在同一竞品 URL');
        const row = await this.competitors.save(this.competitors.create({
            project,
            url: dto.url,
            domain: parsed.hostname,
            label: dto.label ?? null,
            status: 'pending',
        }));
        return this.toClient(row);
    }
    async projectIdOf(id) {
        const row = await this.competitors.findOne({ where: { id }, relations: { project: true } });
        if (!row)
            throw new common_1.NotFoundException('竞品不存在');
        return row.project.id;
    }
    async analyze(id, keyword, taskId) {
        const row = await this.competitors.findOne({ where: { id }, relations: { project: true } });
        if (!row)
            throw new common_1.NotFoundException('竞品不存在');
        const task = taskId
            ? { id: taskId }
            : await this.progress.createRunning({
                taskType: 'competitor_analyze',
                stage: 'fetching',
                inputJson: { competitor_id: row.id, url: row.url, keyword, project_id: row.project.id },
            });
        const start = Date.now();
        try {
            await this.progress.stage(task.id, 'fetching', 20, `抓取竞品页面:${row.url}`);
            const html = await (0, page_fetch_1.fetchPageHtml)(row.url);
            await this.progress.stage(task.id, 'analyze', 60, '提取结构指标');
            const res = await this.ai.analyzeCompetitor({ html, url: row.url, keyword });
            const metrics = (res.data ?? {});
            row.status = 'analyzed';
            row.seoScore = metrics.seo_score ?? null;
            row.geoScore = metrics.geo_score ?? null;
            row.wordCount = metrics.word_count ?? null;
            row.h2Count = metrics.h2_count ?? null;
            row.resultJson = metrics;
            row.errorMessage = null;
            row.lastAnalyzedAt = new Date();
            await this.competitors.save(row);
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    competitor_id: row.id,
                    seo_score: row.seoScore,
                    geo_score: row.geoScore,
                    word_count: row.wordCount,
                    h2_count: row.h2Count,
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                finishedAt: new Date(),
            });
            return { ...this.toClient(row), taskId: task.id };
        }
        catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            row.status = 'failed';
            row.errorMessage = message;
            row.lastAnalyzedAt = new Date();
            await this.competitors.save(row);
            await this.progress.fail(task.id, message, { durationMs: Date.now() - start });
            throw new common_1.BadRequestException(message);
        }
    }
    async analyzeAll(projectId, ids, keyword, taskId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const qb = this.competitors
            .createQueryBuilder('c')
            .where('c.project_id = :pid', { pid: project.id });
        if (ids && ids.length > 0)
            qb.andWhere('c.id IN (:...ids)', { ids });
        const rows = await qb.orderBy('c.id', 'ASC').getMany();
        const task = taskId
            ? { id: taskId }
            : await this.progress.createRunning({
                taskType: 'competitor_analyze_all',
                stage: 'analyze',
                inputJson: { project_id: project.id, ids: ids ?? null, keyword: keyword ?? null, count: rows.length },
            });
        const started = Date.now();
        try {
            await this.progress.stage(task.id, 'analyze', 5, `准备分析 ${rows.length} 个竞品`);
            const results = [];
            for (const [index, row] of rows.entries()) {
                const label = row.domain ?? row.url;
                await this.progress.stage(task.id, 'analyze', Math.round(5 + (85 * index) / Math.max(1, rows.length)), `竞品 ${index + 1}/${rows.length}:${label}`);
                try {
                    await this.analyze(row.id, keyword);
                    results.push({ id: row.id, ok: true });
                }
                catch (e) {
                    results.push({ id: row.id, ok: false, error: e instanceof Error ? e.message : String(e) });
                }
            }
            const payload = {
                total: rows.length,
                succeeded: results.filter((r) => r.ok).length,
                failed: results.filter((r) => !r.ok).length,
                results,
            };
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: payload,
                durationMs: Date.now() - started,
            }, `完成 ${payload.succeeded}/${payload.total}(失败 ${payload.failed})`);
            return payload;
        }
        catch (e) {
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async gap(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const qb = this.competitors
            .createQueryBuilder('c')
            .where('c.project_id = :pid', { pid: project.id })
            .andWhere('c.status = :status', { status: 'analyzed' });
        if (dto.competitor_ids && dto.competitor_ids.length > 0) {
            qb.andWhere('c.id IN (:...ids)', { ids: dto.competitor_ids });
        }
        const rows = await qb.orderBy('c.id', 'DESC').take(10).getMany();
        if (rows.length === 0) {
            throw new common_1.BadRequestException('没有可用于对比的竞品,请先添加并完成竞品分析');
        }
        const ownHtml = dto.html?.trim() || (dto.url ? await this.fetchOwn(dto.url) : '');
        if (!ownHtml)
            throw new common_1.BadRequestException('请提供自有页面的 URL 或 HTML');
        const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'competitor_gap',
                stage: 'llm_call',
                inputJson: {
                    url: dto.url,
                    keyword: dto.keyword,
                    competitor_count: rows.length,
                    html_chars: ownHtml.length,
                    project_id: project.id,
                },
            });
        const start = Date.now();
        try {
            await this.progress.stage(task.id, 'llm_call', 40, `与 ${rows.length} 个竞品做内容缺口对比`);
            const res = await this.ai.competitorGap({
                ownHtml,
                ownUrl: dto.url,
                keyword: dto.keyword,
                competitors: rows.map((r) => ({
                    ...(r.resultJson ?? {}),
                    domain: r.domain,
                    url: r.url,
                })),
            });
            const data = (res.data ?? {});
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    competitor_count: rows.length,
                    gap_count: data.gaps?.length ?? 0,
                    model_error: data.model_error ?? null,
                    result: {
                        keyword: dto.keyword ?? null,
                        own_url: dto.url ?? null,
                        own: data.own ?? null,
                        rivals: rows.map((r) => ({ id: r.id, url: r.url, domain: r.domain, label: r.label })),
                        comparison: data.comparison ?? [],
                        uncovered_headings: data.uncoveredHeadings ?? [],
                        gaps: data.gaps ?? [],
                        outline_additions: data.outlineAdditions ?? [],
                        recommendations: data.recommendations ?? [],
                        model_error: data.model_error ?? null,
                    },
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: data.provider ?? null,
                modelName: data.model ?? null,
                finishedAt: new Date(),
            });
            return {
                taskId: task.id,
                keyword: dto.keyword ?? null,
                ownUrl: dto.url ?? null,
                own: data.own ?? null,
                rivalCount: rows.length,
                rivals: rows.map((r) => ({ id: r.id, url: r.url, domain: r.domain, label: r.label })),
                comparison: data.comparison ?? [],
                uncoveredHeadings: data.uncoveredHeadings ?? [],
                gaps: data.gaps ?? [],
                outlineAdditions: data.outlineAdditions ?? [],
                recommendations: data.recommendations ?? [],
                model: data.model ?? null,
                provider: data.provider ?? null,
                latencyMs: res.duration_ms ?? Date.now() - start,
                modelError: data.model_error ?? null,
            };
        }
        catch (e) {
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async remove(id) {
        const row = await this.competitors.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('竞品不存在');
        await this.competitors.remove(row);
        return { id };
    }
    async fetchOwn(url) {
        try {
            return await (0, page_fetch_1.fetchPageHtml)(url);
        }
        catch (e) {
            throw new common_1.BadRequestException(e instanceof Error ? e.message : String(e));
        }
    }
    toClient(r) {
        const metrics = (r.resultJson ?? {});
        return {
            id: r.id,
            url: r.url,
            domain: r.domain,
            label: r.label,
            status: r.status,
            seoScore: r.seoScore,
            geoScore: r.geoScore,
            wordCount: r.wordCount,
            h2Count: r.h2Count,
            tables: metrics.tables ?? 0,
            hasFaq: metrics.has_faq ?? false,
            lists: metrics.lists ?? { ul: 0, ol: 0, li: 0 },
            images: metrics.images ?? { total: 0, missing_alt: 0 },
            schemaTypes: metrics.schema_types ?? [],
            title: metrics.title ?? null,
            keywords: metrics.keywords ?? [],
            errorMessage: r.errorMessage,
            lastAnalyzedAt: r.lastAnalyzedAt,
            createdAt: r.createdAt,
        };
    }
};
exports.CompetitorsService = CompetitorsService;
exports.CompetitorsService = CompetitorsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Competitor)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        ai_client_service_1.AiClientService,
        projects_service_1.ProjectsService,
        task_progress_service_1.TaskProgressService])
], CompetitorsService);
//# sourceMappingURL=competitors.service.js.map