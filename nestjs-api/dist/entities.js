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
Object.defineProperty(exports, "__esModule", { value: true });
exports.AiTask = exports.Keyword = exports.Project = void 0;
const typeorm_1 = require("typeorm");
let Project = class Project {
};
exports.Project = Project;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], Project.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 255 }),
    __metadata("design:type", String)
], Project.prototype, "name", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 255, nullable: true }),
    __metadata("design:type", Object)
], Project.prototype, "domain", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 16, default: 'en' }),
    __metadata("design:type", String)
], Project.prototype, "language", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Project.prototype, "createdAt", void 0);
exports.Project = Project = __decorate([
    (0, typeorm_1.Entity)('projects')
], Project);
let Keyword = class Keyword {
};
exports.Keyword = Keyword;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], Keyword.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => Project, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'project_id' }),
    __metadata("design:type", Project)
], Keyword.prototype, "project", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 500 }),
    __metadata("design:type", String)
], Keyword.prototype, "keyword", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'search_volume',
        type: 'bigint',
        default: 0,
        transformer: { to: (v) => v, from: (v) => Number(v) },
    }),
    __metadata("design:type", Number)
], Keyword.prototype, "searchVolume", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'kd_score', type: 'int', default: 0 }),
    __metadata("design:type", Number)
], Keyword.prototype, "kdScore", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, nullable: true }),
    __metadata("design:type", Object)
], Keyword.prototype, "intent", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'cluster_id',
        type: 'bigint',
        nullable: true,
        transformer: { to: (v) => v, from: (v) => (v == null ? null : Number(v)) },
    }),
    __metadata("design:type", Object)
], Keyword.prototype, "clusterId", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'priority_score', type: 'int', default: 0 }),
    __metadata("design:type", Number)
], Keyword.prototype, "priorityScore", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, default: 'draft' }),
    __metadata("design:type", String)
], Keyword.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Keyword.prototype, "createdAt", void 0);
exports.Keyword = Keyword = __decorate([
    (0, typeorm_1.Entity)('keywords')
], Keyword);
let AiTask = class AiTask {
};
exports.AiTask = AiTask;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], AiTask.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'task_type', length: 64 }),
    __metadata("design:type", String)
], AiTask.prototype, "taskType", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, default: 'pending' }),
    __metadata("design:type", String)
], AiTask.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 64, nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "stage", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'input_json', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "inputJson", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'output_json', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "outputJson", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'error_message', type: 'text', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "errorMessage", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'trace_id', length: 64, nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "traceId", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'model_provider', length: 32, nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "modelProvider", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'model_name', length: 128, nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "modelName", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'duration_ms', type: 'int', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "durationMs", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], AiTask.prototype, "createdAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'started_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "startedAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'finished_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "finishedAt", void 0);
exports.AiTask = AiTask = __decorate([
    (0, typeorm_1.Entity)('ai_tasks')
], AiTask);
//# sourceMappingURL=entities.js.map