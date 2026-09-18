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
var TaskProgressService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.TaskProgressService = exports.TERMINAL_STATUSES = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../entities");
const queue_service_1 = require("./queue.service");
exports.TERMINAL_STATUSES = ['completed', 'failed', 'pending_review', 'canceled'];
let TaskProgressService = TaskProgressService_1 = class TaskProgressService {
    constructor(tasks, queue) {
        this.tasks = tasks;
        this.queue = queue;
        this.logger = new common_1.Logger(TaskProgressService_1.name);
    }
    async createQueued(input) {
        const row = await this.tasks.save(this.tasks.create({
            taskType: input.taskType,
            status: 'queued',
            stage: 'queued',
            progress: 0,
            inputJson: { ...(input.inputJson ?? {}), project_id: input.projectId ?? null },
            stagesJson: [],
            updatedAt: new Date(),
        }));
        await this.emit(row.id, {
            status: 'queued',
            stage: 'queued',
            progress: 0,
            message: '已进入队列',
        });
        return row;
    }
    async createRunning(input) {
        return this.tasks.save(this.tasks.create({
            taskType: input.taskType,
            status: 'running',
            stage: input.stage ?? null,
            progress: 0,
            inputJson: input.inputJson ?? null,
            stagesJson: [],
            attempts: 1,
            startedAt: new Date(),
            updatedAt: new Date(),
        }));
    }
    async begin(taskId, stage, message) {
        const row = await this.tasks.findOne({ where: { id: taskId } });
        if (!row)
            throw new Error(`任务不存在: ${taskId}`);
        await this.tasks.update(taskId, {
            status: 'running',
            stage,
            progress: Math.max(row.progress ?? 0, 1),
            attempts: (row.attempts ?? 0) + 1,
            startedAt: row.startedAt ?? new Date(),
            updatedAt: new Date(),
            errorMessage: null,
        });
        await this.appendStage(taskId, stage, Math.max(row.progress ?? 0, 1));
        await this.emit(taskId, {
            status: 'running',
            stage,
            progress: Math.max(row.progress ?? 0, 1),
            message: message ?? '开始执行',
        });
    }
    async stage(taskId, stage, progress, message) {
        const pct = Math.max(0, Math.min(100, Math.round(progress)));
        await this.tasks.update(taskId, {
            stage,
            progress: pct,
            updatedAt: new Date(),
        });
        await this.appendStage(taskId, stage, pct);
        await this.emit(taskId, { status: 'running', stage, progress: pct, message });
    }
    async finish(taskId, patch, message) {
        const status = patch.status;
        const row = await this.tasks.findOne({ where: { id: taskId } });
        const progress = status === 'completed' || status === 'pending_review' ? 100 : (row?.progress ?? 0);
        const update = {
            ...patch,
            progress,
            updatedAt: new Date(),
            finishedAt: patch.finishedAt ?? new Date(),
            stage: patch.stage !== undefined ? patch.stage : status,
        };
        await this.tasks.update(taskId, update);
        await this.appendStage(taskId, String(patch.stage ?? status), progress);
        await this.emit(taskId, {
            status,
            stage: patch.stage ?? status,
            progress,
            message: message ?? (status === 'failed' ? '执行失败' : '已完成'),
        });
    }
    async fail(taskId, error, patch = {}) {
        const message = error instanceof Error ? error.message : String(error);
        await this.finish(taskId, { ...patch, status: 'failed', errorMessage: message }, message);
    }
    async cancel(taskId) {
        const row = await this.tasks.findOne({ where: { id: taskId } });
        if (!row)
            return false;
        if (!['queued', 'pending'].includes(row.status))
            return false;
        await this.finish(taskId, { status: 'canceled', stage: 'canceled' }, '已被取消');
        return true;
    }
    async isStillQueued(taskId) {
        const row = await this.tasks.findOne({ where: { id: taskId } });
        return !!row && ['queued', 'pending'].includes(row.status);
    }
    async load(taskId) {
        return this.tasks.findOne({ where: { id: taskId } });
    }
    async snapshot(taskId) {
        const row = await this.tasks.findOne({ where: { id: taskId } });
        if (!row)
            return null;
        return {
            taskId: row.id,
            status: row.status,
            stage: row.stage,
            progress: row.progress ?? 0,
            message: row.errorMessage ?? null,
            at: (row.updatedAt ?? row.createdAt ?? new Date()).toISOString(),
        };
    }
    async appendStage(taskId, stage, progress) {
        try {
            const rows = (await this.tasks.query(`SELECT stages_json -> -1 AS last FROM ai_tasks WHERE id = $1`, [taskId]));
            const last = rows?.[0]?.last ?? null;
            const now = Date.now();
            const durationMs = last?.at ? Math.max(0, now - new Date(last.at).getTime()) : null;
            const entry = { stage, at: new Date(now).toISOString(), progress, durationMs };
            await this.tasks.query(`UPDATE ai_tasks
            SET stages_json = COALESCE(stages_json, '[]'::jsonb) || $1::jsonb
          WHERE id = $2`, [JSON.stringify([entry]), taskId]);
        }
        catch (e) {
            this.logger.warn(`阶段时间线写入失败 task=${taskId}: ${e}`);
        }
    }
    async emit(taskId, payload) {
        try {
            await this.queue.publish({
                taskId,
                status: payload.status,
                stage: payload.stage,
                progress: payload.progress,
                message: payload.message ?? null,
                at: new Date().toISOString(),
            });
        }
        catch (e) {
            this.logger.warn(`进度事件发布失败 task=${taskId}: ${e}`);
        }
    }
};
exports.TaskProgressService = TaskProgressService;
exports.TaskProgressService = TaskProgressService = TaskProgressService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        queue_service_1.QueueService])
], TaskProgressService);
//# sourceMappingURL=task-progress.service.js.map