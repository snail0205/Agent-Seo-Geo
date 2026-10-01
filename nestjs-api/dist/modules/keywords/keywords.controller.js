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
exports.KeywordsController = exports.AnalyzeDto = exports.ExpandDto = void 0;
const common_1 = require("@nestjs/common");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const to_boolean_decorator_1 = require("../../common/to-boolean.decorator");
const tasks_service_1 = require("../tasks/tasks.service");
const keywords_service_1 = require("./keywords.service");
class ExpandDto {
    constructor() {
        this.count = 10;
    }
}
exports.ExpandDto = ExpandDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], ExpandDto.prototype, "seed", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(3),
    (0, class_validator_1.Max)(30),
    __metadata("design:type", Number)
], ExpandDto.prototype, "count", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], ExpandDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], ExpandDto.prototype, "async", void 0);
class AnalyzeDto {
}
exports.AnalyzeDto = AnalyzeDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], AnalyzeDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], AnalyzeDto.prototype, "async", void 0);
let KeywordsController = class KeywordsController {
    constructor(keywords, tasks) {
        this.keywords = keywords;
        this.tasks = tasks;
    }
    enqueue(taskType, dto, projectId) {
        const { async: _asyncFlag, ...payload } = dto;
        return this.tasks.enqueue({ task_type: taskType, payload, project_id: projectId });
    }
    list(projectId) {
        return this.keywords.list(projectId ? Number(projectId) : undefined);
    }
    expand(dto) {
        if (dto.async)
            return this.enqueue('keyword_expand', { ...dto }, dto.project_id);
        return this.keywords.expand(dto.seed, dto.count, dto.project_id);
    }
    analyze(dto) {
        if (dto.async)
            return this.enqueue('keyword_analyze', { ...dto }, dto.project_id);
        return this.keywords.analyze(dto.project_id);
    }
};
exports.KeywordsController = KeywordsController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Query)('project_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], KeywordsController.prototype, "list", null);
__decorate([
    (0, common_1.Post)('expand'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [ExpandDto]),
    __metadata("design:returntype", void 0)
], KeywordsController.prototype, "expand", null);
__decorate([
    (0, common_1.Post)('analyze'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [AnalyzeDto]),
    __metadata("design:returntype", void 0)
], KeywordsController.prototype, "analyze", null);
exports.KeywordsController = KeywordsController = __decorate([
    (0, common_1.Controller)('keywords'),
    __metadata("design:paramtypes", [keywords_service_1.KeywordsService,
        tasks_service_1.TasksService])
], KeywordsController);
//# sourceMappingURL=keywords.controller.js.map