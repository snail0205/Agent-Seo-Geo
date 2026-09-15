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
const GEO_LABELS = [
    'answer_block',
    'list_structure',
    'table_structure',
    'faq_structure',
    'schema_jsonld',
];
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
            const geo = audit.geo ?? null;
            const row = await this.reports.save(this.reports.create({
                project,
                url: dto.url ?? null,
                auditType: 'page',
                resultJson: { issues, suggestions: audit.suggestions ?? [], geo },
                score,
                geoScore: geo?.score ?? null,
            }));
            await this.tasks.update(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: { report_id: row.id, score, geo_score: geo?.score ?? null, issue_count: issues.length },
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
                geo,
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
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'audit_rewrite',
            status: 'running',
            stage: 'llm_call',
            inputJson: { url: dto.url, keyword: dto.keyword, html_chars: html.length, project_id: project.id },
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
    async geoSummary(projectId) {
        const where = projectId ? { project: { id: projectId } } : {};
        const reports = await this.reports.find({
            where,
            order: { id: 'DESC' },
            take: 200,
        });
        const items = [];
        for (const r of reports) {
            const geo = (r.resultJson?.geo ?? null);
            if (geo && Array.isArray(geo.checks))
                items.push({ report: r, geo });
        }
        const scores = items.map((i) => i.geo.score);
        const checks = GEO_LABELS.map((label) => {
            let total = 0;
            let passed = 0;
            for (const { geo } of items) {
                const c = geo.checks.find((x) => x.label === label);
                if (!c)
                    continue;
                total += 1;
                if (c.ok)
                    passed += 1;
            }
            return { label, passed, total, rate: total ? Math.round((100 * passed) / total) : 0 };
        });
        const coverage = checks.length
            ? Math.round(checks.reduce((s, c) => s + c.rate, 0) / checks.length)
            : 0;
        const days = 14;
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const buckets = [];
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i);
            buckets.push({ date: `${d.getMonth() + 1}/${d.getDate()}`, sum: 0, count: 0 });
        }
        for (const { report, geo } of items) {
            const d = new Date(report.createdAt);
            const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
            const idx = Math.round((today.getTime() - day.getTime()) / 86400000);
            if (idx >= 0 && idx < days) {
                const b = buckets[days - 1 - idx];
                b.sum += geo.score;
                b.count += 1;
            }
        }
        const trend = buckets.map((b) => ({
            date: b.date,
            avgScore: b.count ? Math.round(b.sum / b.count) : null,
            count: b.count,
        }));
        return {
            totalAudits: items.length,
            avgGeoScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0,
            best: scores.length ? Math.max(...scores) : null,
            worst: scores.length ? Math.min(...scores) : null,
            coverage,
            checks,
            trend,
            recent: items.slice(0, 10).map(({ report, geo }) => ({
                id: report.id,
                url: report.url,
                seoScore: report.score,
                geoScore: geo.score,
                checks: geo.checks,
                createdAt: report.createdAt,
            })),
        };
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