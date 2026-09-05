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
exports.AuditsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const ai_client_service_1 = require("../../common/ai-client.service");
const projects_service_1 = require("../projects/projects.service");
const WEIGHTS = {
    h1: 15,
    hierarchy: 15,
    title: 15,
    description: 10,
    images: 15,
    schema: 15,
    keyword: 10,
    length: 5,
};
const PENALTY = { high: 8, medium: 4, low: 1 };
function categoryScores(issues) {
    const worst = {};
    for (const it of issues) {
        worst[it.type] = Math.max(worst[it.type] ?? 0, PENALTY[it.severity] ?? 1);
    }
    const scores = {};
    for (const [key, weight] of Object.entries(WEIGHTS)) {
        const deducted = worst[key] ? Math.min(weight, worst[key]) : 0;
        scores[key] = Math.max(0, Math.min(100, Math.round(100 * (1 - deducted / weight))));
    }
    return scores;
}
let AuditsService = class AuditsService {
    constructor(reports, tasks, ai, projects) {
        this.reports = reports;
        this.tasks = tasks;
        this.ai = ai;
        this.projects = projects;
    }
    list(projectId) {
        const where = projectId ? { project: { id: projectId } } : {};
        return this.reports.find({
            where,
            order: { id: 'DESC' },
            take: 50,
            relations: { project: true },
        });
    }
    async findOne(id) {
        const report = await this.reports.findOne({ where: { id }, relations: { project: true } });
        if (!report)
            throw new common_1.NotFoundException('审计报告不存在');
        return report;
    }
    async run(dto) {
        const html = dto.html?.trim() || (dto.url ? await this.fetchHtml(dto.url) : '');
        if (!html)
            throw new common_1.BadRequestException('请提供 HTML 或可访问的 URL');
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'page_audit',
            status: 'running',
            stage: 'scanning',
            inputJson: { url: dto.url, keyword: dto.keyword, html_chars: html.length, project_id: project.id },
            startedAt: new Date(),
        }));
        try {
            const start = Date.now();
            const res = await this.ai.auditPage({ html, url: dto.url, keyword: dto.keyword });
            const audit = (res.data ?? {});
            const issues = audit.issues ?? [];
            const score = audit.score ?? 0;
            const row = await this.reports.save(this.reports.create({
                project,
                url: dto.url ?? null,
                auditType: 'page',
                resultJson: { issues, suggestions: audit.suggestions ?? [] },
                score,
            }));
            await this.tasks.update(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: { report_id: row.id, score, issue_count: issues.length },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                finishedAt: new Date(),
            });
            return {
                taskId: task.id,
                reportId: row.id,
                url: dto.url ?? null,
                score,
                categoryScores: categoryScores(issues),
                issues,
                suggestions: audit.suggestions ?? [],
                latencyMs: res.duration_ms ?? Date.now() - start,
            };
        }
        catch (e) {
            await this.tasks.update(task.id, {
                status: 'failed',
                stage: null,
                errorMessage: e instanceof Error ? e.message : String(e),
                finishedAt: new Date(),
            });
            throw e;
        }
    }
    async rewrite(dto) {
        const html = dto.html?.trim() || (dto.url ? await this.fetchHtml(dto.url) : '');
        if (!html)
            throw new common_1.BadRequestException('请提供 HTML 或可访问的 URL');
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'audit_rewrite',
            status: 'running',
            stage: 'llm_call',
            inputJson: { url: dto.url, keyword: dto.keyword, html_chars: html.length },
            startedAt: new Date(),
        }));
        try {
            const start = Date.now();
            const res = await this.ai.rewriteSuggestions({ html, url: dto.url, keyword: dto.keyword });
            const data = (res.data ?? {});
            const suggestions = data.suggestions ?? [];
            await this.tasks.update(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    suggestion_count: suggestions.length,
                    audit_score: data.audit_score ?? null,
                    model_error: data.model_error ?? null,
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
                suggestions,
                model: data.model ?? null,
                provider: data.provider ?? null,
                latencyMs: res.duration_ms ?? Date.now() - start,
                modelError: data.model_error ?? null,
                auditScore: data.audit_score ?? null,
                issueCount: data.issue_count ?? 0,
            };
        }
        catch (e) {
            await this.tasks.update(task.id, {
                status: 'failed',
                stage: null,
                errorMessage: e instanceof Error ? e.message : String(e),
                finishedAt: new Date(),
            });
            throw e;
        }
    }
    async fetchHtml(url) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
            const res = await fetch(url, {
                signal: controller.signal,
                redirect: 'follow',
                headers: { 'User-Agent': 'SeoGeo-Agent/1.0' },
            });
            if (!res.ok)
                throw new Error(`HTTP ${res.status}`);
            return await res.text();
        }
        catch (e) {
            throw new common_1.BadRequestException(`无法抓取页面(${url}): ${e instanceof Error ? e.message : String(e)}`);
        }
        finally {
            clearTimeout(timer);
        }
    }
};
exports.AuditsService = AuditsService;
exports.AuditsService = AuditsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.AuditReport)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        ai_client_service_1.AiClientService,
        projects_service_1.ProjectsService])
], AuditsService);
//# sourceMappingURL=audits.service.js.map