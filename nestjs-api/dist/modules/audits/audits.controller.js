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
exports.AuditsController = exports.RewriteAuditDto = exports.RunAuditDto = void 0;
const common_1 = require("@nestjs/common");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const to_boolean_decorator_1 = require("../../common/to-boolean.decorator");
const tasks_service_1 = require("../tasks/tasks.service");
const audits_service_1 = require("./audits.service");
class RunAuditDto {
}
exports.RunAuditDto = RunAuditDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RunAuditDto.prototype, "html", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RunAuditDto.prototype, "url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RunAuditDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], RunAuditDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RunAuditDto.prototype, "async", void 0);
class RewriteAuditDto {
}
exports.RewriteAuditDto = RewriteAuditDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RewriteAuditDto.prototype, "html", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RewriteAuditDto.prototype, "url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RewriteAuditDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], RewriteAuditDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RewriteAuditDto.prototype, "async", void 0);
let AuditsController = class AuditsController {
    constructor(audits, tasks) {
        this.audits = audits;
        this.tasks = tasks;
    }
    enqueue(taskType, dto, projectId) {
        const { async: _asyncFlag, ...payload } = dto;
        return this.tasks.enqueue({ task_type: taskType, payload, project_id: projectId });
    }
    list(projectId) {
        return this.audits.list(projectId ? Number(projectId) : undefined);
    }
    geoSummary(projectId) {
        return this.audits.geoSummary(projectId ? Number(projectId) : undefined);
    }
    findOne(id) {
        return this.audits.findOne(id);
    }
    run(dto) {
        if (dto.async)
            return this.enqueue('page_audit', { ...dto }, dto.project_id);
        return this.audits.run(dto);
    }
    rewrite(dto) {
        if (dto.async)
            return this.enqueue('audit_rewrite', { ...dto }, dto.project_id);
        return this.audits.rewrite(dto);
    }
};
exports.AuditsController = AuditsController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Query)('project_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], AuditsController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('geo-summary'),
    __param(0, (0, common_1.Query)('project_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], AuditsController.prototype, "geoSummary", null);
__decorate([
    (0, common_1.Get)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", void 0)
], AuditsController.prototype, "findOne", null);
__decorate([
    (0, common_1.Post)(),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [RunAuditDto]),
    __metadata("design:returntype", void 0)
], AuditsController.prototype, "run", null);
__decorate([
    (0, common_1.Post)('rewrite'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [RewriteAuditDto]),
    __metadata("design:returntype", void 0)
], AuditsController.prototype, "rewrite", null);
exports.AuditsController = AuditsController = __decorate([
    (0, common_1.Controller)('audits'),
    __metadata("design:paramtypes", [audits_service_1.AuditsService,
        tasks_service_1.TasksService])
], AuditsController);
//# sourceMappingURL=audits.controller.js.map