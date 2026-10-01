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
exports.TasksService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const queue_service_1 = require("../../common/queue.service");
const task_progress_service_1 = require("../../common/task-progress.service");
const task_types_1 = require("../../common/task-types");
let TasksService = class TasksService {
    constructor(tasks, queue, progress) {
        this.tasks = tasks;
        this.queue = queue;
        this.progress = progress;
    }
    async list(filter) {
        const limit = Math.min(Math.max(filter?.limit ?? 100, 1), 500);
        const where = {};
        if (filter?.status && filter.status !== 'all') {
            where.status = filter.status === 'running' ? (0, typeorm_2.In)(['running', 'queued']) : filter.status;
        }
        const rows = await this.tasks.find({ where, order: { id: 'DESC' }, take: limit });
        const projectId = filter?.projectId;
        const filtered = projectId
            ? rows.filter((r) => Number(r.inputJson?.project_id) === Number(projectId))
            : rows;
        return filtered.map((r) => this.toView(r));
    }
    async findOne(id) {
        const row = await this.tasks.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('任务不存在');
        return this.toView(row);
    }
    async enqueue(dto) {
        if (!(0, task_types_1.isQueueTaskType)(dto.task_type)) {
            throw new common_1.NotFoundException(`不支持异步执行的任务类型: ${dto.task_type}(支持: ${task_types_1.QUEUE_TASK_TYPES.join(', ')})`);
        }
        const row = await this.progress.createQueued({
            taskType: dto.task_type,
            inputJson: dto.payload ?? {},
            projectId: dto.project_id,
        });
        let position;
        try {
            position = await this.queue.enqueue(row.id);
        }
        catch (e) {
            await this.progress.fail(row.id, `任务队列不可用: ${e instanceof Error ? e.message : e}`);
            throw new common_1.ServiceUnavailableException('任务队列不可用,请检查 Redis(REDIS_URL)');
        }
        return {
            taskId: row.id,
            taskType: row.taskType,
            taskTypeLabel: task_types_1.QUEUE_TASK_LABELS[row.taskType] ?? row.taskType,
            status: 'queued',
            queuePosition: position,
            streamUrl: `/api/tasks/${row.id}/stream`,
        };
    }
    async cancel(id) {
        const row = await this.tasks.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('任务不存在');
        const ok = await this.progress.cancel(id);
        if (!ok) {
            return { taskId: id, canceled: false, status: row.status, message: '任务已开始执行,无法取消' };
        }
        return { taskId: id, canceled: true, status: 'canceled', message: '任务已取消' };
    }
    async stats() {
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const [queued, running, failed24h, done24h] = await Promise.all([
            this.tasks.count({ where: { status: (0, typeorm_2.In)(['queued', 'pending']) } }),
            this.tasks.count({ where: { status: 'running' } }),
            this.tasks.count({ where: { status: 'failed', createdAt: (0, typeorm_2.MoreThan)(since) } }),
            this.tasks.count({
                where: { status: (0, typeorm_2.In)(['completed', 'pending_review']), createdAt: (0, typeorm_2.MoreThan)(since) },
            }),
        ]);
        let queue = null;
        let queueError = null;
        try {
            queue = await this.queue.stats();
        }
        catch (e) {
            queueError = e instanceof Error ? e.message : String(e);
        }
        const finished = failed24h + done24h;
        return {
            tasks: { queued, running, failed24h, done24h },
            errorRate24h: finished === 0 ? 0 : Math.round((failed24h / finished) * 1000) / 10,
            queue,
            queueError,
            supportedTypes: task_types_1.QUEUE_TASK_TYPES.map((t) => ({ type: t, label: task_types_1.QUEUE_TASK_LABELS[t] ?? t })),
        };
    }
    async initialEvent(id) {
        const row = await this.tasks.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('任务不存在');
        return {
            taskId: row.id,
            status: row.status,
            stage: row.stage,
            progress: row.progress ?? 0,
            message: row.errorMessage ?? null,
            at: (row.updatedAt ?? row.createdAt ?? new Date()).toISOString(),
        };
    }
    subscribe(id, cb) {
        return this.queue.subscribe(id, cb);
    }
    isTerminal(status) {
        return task_progress_service_1.TERMINAL_STATUSES.includes(status);
    }
    toView(row) {
        const articleId = Number(row.outputJson?.article_id);
        const hasArticle = Number.isFinite(articleId) && articleId > 0;
        return {
            id: row.id,
            taskType: row.taskType,
            taskTypeLabel: task_types_1.QUEUE_TASK_LABELS[row.taskType] ?? row.taskType,
            status: row.status,
            stage: row.stage,
            progress: row.progress ?? 0,
            stages: row.stagesJson ?? [],
            attempts: row.attempts ?? 0,
            inputJson: row.inputJson,
            outputJson: row.outputJson,
            errorMessage: row.errorMessage,
            traceId: row.traceId,
            modelProvider: row.modelProvider,
            modelName: row.modelName,
            durationMs: row.durationMs,
            fallbackCount: row.fallbackCount,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
            startedAt: row.startedAt,
            finishedAt: row.finishedAt,
            articleId: hasArticle ? articleId : null,
            review: hasArticle && row.status === 'pending_review'
                ? {
                    articleId,
                    endpoint: `/api/articles/${articleId}/review`,
                    actions: [
                        { action: 'approve', label: '通过', requiresNote: false },
                        { action: 'rollback', label: '回退到大纲', requiresNote: false },
                        { action: 'reject', label: '驳回', requiresNote: true },
                    ],
                }
                : null,
        };
    }
};
exports.TasksService = TasksService;
exports.TasksService = TasksService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        queue_service_1.QueueService,
        task_progress_service_1.TaskProgressService])
], TasksService);
//# sourceMappingURL=tasks.service.js.map