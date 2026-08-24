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
const projects_service_1 = require("../projects/projects.service");
let KeywordsService = class KeywordsService {
    constructor(keywords, tasks, ai, projects) {
        this.keywords = keywords;
        this.tasks = tasks;
        this.ai = ai;
        this.projects = projects;
    }
    list(projectId) {
        const where = projectId ? { project: { id: projectId } } : {};
        return this.keywords.find({
            where,
            order: { id: 'DESC' },
            take: 100,
            relations: { project: true },
        });
    }
    async expand(seed, count, projectId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'keyword_expand',
            status: 'running',
            stage: 'llm_call',
            inputJson: { seed, count, project_id: project.id },
            startedAt: new Date(),
        }));
        try {
            const start = Date.now();
            const res = await this.ai.expandKeywords(seed, count);
            const items = (res.data?.keywords ?? []);
            const rows = this.keywords.create(items.map((k) => ({
                project,
                keyword: k.keyword,
                searchVolume: 0,
                kdScore: 0,
                intent: k.intent ?? null,
                clusterId: null,
                priorityScore: 0,
                status: 'draft',
            })));
            await this.keywords.save(rows);
            await this.tasks.update(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: { keyword_count: rows.length },
                durationMs: Date.now() - start,
                modelProvider: res.data?.provider ?? null,
                modelName: res.data?.model ?? null,
                finishedAt: new Date(),
            });
            return {
                taskId: task.id,
                projectId: project.id,
                keywords: rows.map((r) => ({
                    id: r.id,
                    keyword: r.keyword,
                    intent: r.intent,
                    searchVolume: r.searchVolume,
                })),
                model: res.data?.model ?? null,
                provider: res.data?.provider ?? null,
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
};
exports.KeywordsService = KeywordsService;
exports.KeywordsService = KeywordsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Keyword)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        ai_client_service_1.AiClientService,
        projects_service_1.ProjectsService])
], KeywordsService);
//# sourceMappingURL=keywords.service.js.map