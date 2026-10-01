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
exports.CompetitorsController = exports.GapAnalysisDto = exports.AnalyzeAllDto = exports.AnalyzeCompetitorDto = exports.CreateCompetitorDto = void 0;
const common_1 = require("@nestjs/common");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const to_boolean_decorator_1 = require("../../common/to-boolean.decorator");
const tasks_service_1 = require("../tasks/tasks.service");
const competitors_service_1 = require("./competitors.service");
class CreateCompetitorDto {
}
exports.CreateCompetitorDto = CreateCompetitorDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CreateCompetitorDto.prototype, "url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateCompetitorDto.prototype, "label", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreateCompetitorDto.prototype, "project_id", void 0);
class AnalyzeCompetitorDto {
}
exports.AnalyzeCompetitorDto = AnalyzeCompetitorDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], AnalyzeCompetitorDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], AnalyzeCompetitorDto.prototype, "async", void 0);
class AnalyzeAllDto {
}
exports.AnalyzeAllDto = AnalyzeAllDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], AnalyzeAllDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    __metadata("design:type", Array)
], AnalyzeAllDto.prototype, "ids", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], AnalyzeAllDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], AnalyzeAllDto.prototype, "async", void 0);
class GapAnalysisDto {
}
exports.GapAnalysisDto = GapAnalysisDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], GapAnalysisDto.prototype, "url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], GapAnalysisDto.prototype, "html", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], GapAnalysisDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    __metadata("design:type", Array)
], GapAnalysisDto.prototype, "competitor_ids", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], GapAnalysisDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], GapAnalysisDto.prototype, "async", void 0);
let CompetitorsController = class CompetitorsController {
    constructor(competitors, tasks) {
        this.competitors = competitors;
        this.tasks = tasks;
    }
    enqueue(taskType, dto, projectId) {
        const { async: _asyncFlag, ...payload } = dto;
        return this.tasks.enqueue({ task_type: taskType, payload, project_id: projectId });
    }
    list(projectId) {
        return this.competitors.list(projectId ? Number(projectId) : undefined);
    }
    stats(projectId) {
        return this.competitors.stats(projectId ? Number(projectId) : undefined);
    }
    create(dto) {
        return this.competitors.create(dto);
    }
    analyzeAll(dto) {
        if (dto.async)
            return this.enqueue('competitor_analyze_all', { ...dto }, dto.project_id);
        return this.competitors.analyzeAll(dto.project_id, dto.ids, dto.keyword);
    }
    gap(dto) {
        if (dto.async)
            return this.enqueue('competitor_gap', { ...dto }, dto.project_id);
        return this.competitors.gap(dto);
    }
    async analyze(id, dto) {
        if (dto.async) {
            const projectId = await this.competitors.projectIdOf(id);
            return this.enqueue('competitor_analyze', { competitor_id: id, keyword: dto.keyword }, projectId);
        }
        return this.competitors.analyze(id, dto.keyword);
    }
    remove(id) {
        return this.competitors.remove(id);
    }
};
exports.CompetitorsController = CompetitorsController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Query)('project_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], CompetitorsController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('stats'),
    __param(0, (0, common_1.Query)('project_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], CompetitorsController.prototype, "stats", null);
__decorate([
    (0, common_1.Post)(),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [CreateCompetitorDto]),
    __metadata("design:returntype", void 0)
], CompetitorsController.prototype, "create", null);
__decorate([
    (0, common_1.Post)('analyze-all'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [AnalyzeAllDto]),
    __metadata("design:returntype", void 0)
], CompetitorsController.prototype, "analyzeAll", null);
__decorate([
    (0, common_1.Post)('gap'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [GapAnalysisDto]),
    __metadata("design:returntype", void 0)
], CompetitorsController.prototype, "gap", null);
__decorate([
    (0, common_1.Post)(':id/analyze'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, AnalyzeCompetitorDto]),
    __metadata("design:returntype", Promise)
], CompetitorsController.prototype, "analyze", null);
__decorate([
    (0, common_1.Delete)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", void 0)
], CompetitorsController.prototype, "remove", null);
exports.CompetitorsController = CompetitorsController = __decorate([
    (0, common_1.Controller)('competitors'),
    __metadata("design:paramtypes", [competitors_service_1.CompetitorsService,
        tasks_service_1.TasksService])
], CompetitorsController);
//# sourceMappingURL=competitors.controller.js.map