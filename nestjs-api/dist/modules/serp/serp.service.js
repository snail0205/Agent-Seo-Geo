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
exports.SerpService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const ai_client_service_1 = require("../../common/ai-client.service");
const task_progress_service_1 = require("../../common/task-progress.service");
const projects_service_1 = require("../projects/projects.service");
let SerpService = class SerpService {
    constructor(tasks, ai, projects, progress) {
        this.tasks = tasks;
        this.ai = ai;
        this.projects = projects;
        this.progress = progress;
    }
    async search(query, limit, projectId, taskId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const task = taskId
            ? { id: taskId }
            : await this.progress.createRunning({
                taskType: 'serp_search',
                stage: 'fetching',
                inputJson: { query, limit, project_id: project.id },
            });
        const start = Date.now();
        try {
            await this.progress.stage(task.id, 'fetching', 20, `检索 SERP:${query}`);
            const res = await this.ai.searchSerp(query, limit);
            const data = (res.data ?? {});
            const durationMs = res.duration_ms ?? Date.now() - start;
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    serp_status: data.serp_status ?? null,
                    result_count: data.count ?? 0,
                    term_count: Array.isArray(data.terms) ? data.terms.length : 0,
                },
                durationMs,
                traceId: res.trace_id ?? null,
            }, data.serp_status === 'unavailable'
                ? `SearXNG 不可用,已降级(0 条结果)`
                : `得到 ${data.count ?? 0} 条结果`);
            return {
                taskId: task.id,
                projectId: project.id,
                query: data.query ?? query,
                status: data.serp_status ?? 'unavailable',
                message: data.serp_message ?? null,
                count: data.count ?? 0,
                results: (data.results ?? []),
                suggestions: (data.suggestions ?? []),
                answers: (data.answers ?? []),
                terms: (data.terms ?? []),
                durationMs,
            };
        }
        catch (e) {
            await this.progress.fail(task.id, e, { durationMs: Date.now() - start });
            throw e;
        }
    }
};
exports.SerpService = SerpService;
exports.SerpService = SerpService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        ai_client_service_1.AiClientService,
        projects_service_1.ProjectsService,
        task_progress_service_1.TaskProgressService])
], SerpService);
//# sourceMappingURL=serp.service.js.map