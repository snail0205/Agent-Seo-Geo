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
exports.KeywordsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const ai_client_service_1 = require("../../common/ai-client.service");
const task_progress_service_1 = require("../../common/task-progress.service");
const projects_service_1 = require("../projects/projects.service");
let KeywordsService = class KeywordsService {
    constructor(keywords, tasks, ai, projects, progress) {
        this.keywords = keywords;
        this.tasks = tasks;
        this.ai = ai;
        this.projects = projects;
        this.progress = progress;
    }
    list(projectId) {
        const where = projectId ? { project: { id: projectId } } : {};
        return this.keywords.find({
            where,
            order: { id: 'DESC' },
            take: 500,
            relations: { project: true },
        });
    }
    async expand(seed, count, projectId, taskId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const task = taskId
            ? { id: taskId }
            : await this.progress.createRunning({
                taskType: 'keyword_expand',
                stage: 'llm_call',
                inputJson: { seed, count, project_id: project.id },
            });
        try {
            const start = Date.now();
            await this.progress.stage(task.id, 'llm_call', 20, `扩展种子词:${seed}`);
            const res = await this.ai.expandKeywords(seed, count);
            const items = (res.data?.keywords ?? []);
            const rows = this.keywords.create(items.map((k) => ({
                project,
                keyword: k.keyword,
                searchVolume: k.search_volume ?? 0,
                kdScore: k.kd ?? 0,
                intent: k.intent ?? null,
                clusterId: k.cluster_id ?? null,
                clusterName: k.cluster_name ?? null,
                clusterSimilarity: k.cluster_similarity ?? null,
                priorityScore: k.priority_score ?? 0,
                source: k.source === 'serp' ? 'serp' : 'model',
                groundedTerms: Array.isArray(k.grounded_terms) ? k.grounded_terms.slice(0, 5) : null,
                status: 'draft',
            })));
            await this.keywords.save(rows);
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    keyword_count: rows.length,
                    serp_status: res.data?.serp_status ?? null,
                    serp_result_count: res.data?.serp_result_count ?? 0,
                    timings: res.data?.timings ?? null,
                    serp_keyword_count: rows.filter((r) => r.source === 'serp').length,
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: res.data?.provider ?? null,
                modelName: res.data?.model ?? null,
            }, `扩展出 ${rows.length} 个关键词`);
            return {
                taskId: task.id,
                projectId: project.id,
                keywords: rows.map((r) => this.toClient(r)),
                model: res.data?.model ?? null,
                provider: res.data?.provider ?? null,
                latencyMs: res.duration_ms ?? Date.now() - start,
                clustering: res.data?.clustering ?? null,
                serpStatus: res.data?.serp_status ?? null,
                serpResultCount: res.data?.serp_result_count ?? 0,
                serpMessage: res.data?.serp_message ?? null,
            };
        }
        catch (e) {
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async analyze(projectId, taskId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const stored = await this.keywords.find({
            where: { project: { id: project.id } },
            take: 500,
        });
        if (!stored.length) {
            if (taskId) {
                await this.progress.finish(taskId, {
                    status: 'completed',
                    stage: 'done',
                    outputJson: { keyword_count: 0 },
                    finishedAt: new Date(),
                }, '项目下暂无可分析的关键词');
            }
            return { taskId: taskId ?? null, projectId: project.id, keywords: [] };
        }
        const task = taskId
            ? { id: taskId }
            : await this.progress.createRunning({
                taskType: 'keyword_analyze',
                stage: 'llm_call',
                inputJson: { project_id: project.id, keyword_count: stored.length },
            });
        try {
            const start = Date.now();
            const res = await this.ai.analyzeKeywords(stored.map((k) => ({ keyword: k.keyword, intent: k.intent ?? undefined })));
            await this.progress.stage(task.id, 'llm_call', 40, `分析 ${stored.length} 个关键词`);
            const enriched = (res.data?.keywords ?? []);
            const byKeyword = new Map(enriched.map((k) => [k.keyword, k]));
            const rows = [];
            for (const row of stored) {
                const m = byKeyword.get(row.keyword);
                if (!m)
                    continue;
                if (m.intent)
                    row.intent = m.intent;
                if (m.search_volume !== undefined)
                    row.searchVolume = m.search_volume;
                if (m.kd !== undefined)
                    row.kdScore = m.kd;
                if (m.cluster_id !== undefined)
                    row.clusterId = m.cluster_id;
                if (m.cluster_name)
                    row.clusterName = m.cluster_name;
                if (m.cluster_similarity !== undefined)
                    row.clusterSimilarity = m.cluster_similarity;
                if (m.priority_score !== undefined)
                    row.priorityScore = m.priority_score;
                rows.push(row);
            }
            await this.keywords.save(rows);
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: { keyword_count: rows.length },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: res.data?.provider ?? null,
                modelName: res.data?.model ?? null,
                finishedAt: new Date(),
            });
            return {
                taskId: task.id,
                projectId: project.id,
                keywords: rows.map((r) => this.toClient(r)),
                model: res.data?.model ?? null,
                provider: res.data?.provider ?? null,
                latencyMs: res.duration_ms ?? Date.now() - start,
                clustering: res.data?.clustering ?? null,
            };
        }
        catch (e) {
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    toClient(r) {
        return {
            id: r.id,
            keyword: r.keyword,
            intent: r.intent,
            searchVolume: r.searchVolume,
            kdScore: r.kdScore,
            clusterId: r.clusterId,
            clusterName: r.clusterName,
            clusterSimilarity: r.clusterSimilarity,
            priorityScore: r.priorityScore,
            source: r.source ?? 'model',
            groundedTerms: r.groundedTerms ?? [],
        };
    }
};
exports.KeywordsService = KeywordsService;
exports.KeywordsService = KeywordsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Keyword)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        ai_client_service_1.AiClientService,
        projects_service_1.ProjectsService,
        task_progress_service_1.TaskProgressService])
], KeywordsService);
//# sourceMappingURL=keywords.service.js.map