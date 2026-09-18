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
exports.TasksController = exports.EnqueueTaskDto = void 0;
const common_1 = require("@nestjs/common");
const class_validator_1 = require("class-validator");
const class_transformer_1 = require("class-transformer");
const rxjs_1 = require("rxjs");
const tasks_service_1 = require("./tasks.service");
const skip_response_wrap_decorator_1 = require("../../common/skip-response-wrap.decorator");
class EnqueueTaskDto {
}
exports.EnqueueTaskDto = EnqueueTaskDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], EnqueueTaskDto.prototype, "task_type", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], EnqueueTaskDto.prototype, "payload", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], EnqueueTaskDto.prototype, "project_id", void 0);
let TasksController = class TasksController {
    constructor(tasks) {
        this.tasks = tasks;
    }
    list(status, projectId, limit) {
        return this.tasks.list({
            status,
            projectId: projectId ? Number(projectId) : undefined,
            limit: limit ? Number(limit) : undefined,
        });
    }
    stats() {
        return this.tasks.stats();
    }
    enqueue(dto) {
        return this.tasks.enqueue(dto);
    }
    cancel(id) {
        return this.tasks.cancel(id);
    }
    stream(id) {
        return new rxjs_1.Observable((subscriber) => {
            let unsubscribe = null;
            let heartbeat = null;
            let closed = false;
            const close = () => {
                if (closed)
                    return;
                closed = true;
                if (heartbeat)
                    clearInterval(heartbeat);
                heartbeat = null;
                const fn = unsubscribe;
                unsubscribe = null;
                fn?.();
            };
            const push = (event) => {
                subscriber.next({ type: 'progress', data: event });
                if (this.tasks.isTerminal(event.status)) {
                    close();
                    subscriber.complete();
                }
            };
            void (async () => {
                try {
                    const initial = await this.tasks.initialEvent(id);
                    if (closed)
                        return;
                    if (initial) {
                        push(initial);
                        if (closed)
                            return;
                    }
                    unsubscribe = await this.tasks.subscribe(id, push);
                    if (closed) {
                        unsubscribe?.();
                        unsubscribe = null;
                        return;
                    }
                    heartbeat = setInterval(() => {
                        if (!closed)
                            subscriber.next({ type: 'ping', data: { at: Date.now() } });
                    }, 15000);
                }
                catch (e) {
                    close();
                    subscriber.error(e);
                }
            })();
            return () => close();
        });
    }
    findOne(id) {
        return this.tasks.findOne(id);
    }
};
exports.TasksController = TasksController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Query)('status')),
    __param(1, (0, common_1.Query)('project_id')),
    __param(2, (0, common_1.Query)('limit')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String]),
    __metadata("design:returntype", void 0)
], TasksController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('stats'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], TasksController.prototype, "stats", null);
__decorate([
    (0, common_1.Post)(),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [EnqueueTaskDto]),
    __metadata("design:returntype", void 0)
], TasksController.prototype, "enqueue", null);
__decorate([
    (0, common_1.Post)(':id/cancel'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", void 0)
], TasksController.prototype, "cancel", null);
__decorate([
    (0, common_1.Sse)(':id/stream'),
    (0, skip_response_wrap_decorator_1.SkipResponseWrap)(),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", rxjs_1.Observable)
], TasksController.prototype, "stream", null);
__decorate([
    (0, common_1.Get)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", void 0)
], TasksController.prototype, "findOne", null);
exports.TasksController = TasksController = __decorate([
    (0, common_1.Controller)('tasks'),
    __metadata("design:paramtypes", [tasks_service_1.TasksService])
], TasksController);
//# sourceMappingURL=tasks.controller.js.map