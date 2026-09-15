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
exports.CitationsController = exports.UpdateCitationDto = exports.BatchCreateCitationDto = exports.BatchRowDto = exports.CreateCitationDto = void 0;
const common_1 = require("@nestjs/common");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const citations_service_1 = require("./citations.service");
class CreateCitationDto {
}
exports.CreateCitationDto = CreateCitationDto;
__decorate([
    (0, class_validator_1.IsIn)(citations_service_1.CITATION_SOURCES),
    __metadata("design:type", String)
], CreateCitationDto.prototype, "source", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CreateCitationDto.prototype, "query", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateCitationDto.prototype, "cited_url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateCitationDto.prototype, "snippet", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(citations_service_1.CITATION_STATUSES),
    __metadata("design:type", String)
], CreateCitationDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreateCitationDto.prototype, "project_id", void 0);
class BatchRowDto {
}
exports.BatchRowDto = BatchRowDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "source", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "query", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "cited_url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "snippet", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "status", void 0);
class BatchCreateCitationDto {
}
exports.BatchCreateCitationDto = BatchCreateCitationDto;
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => BatchRowDto),
    __metadata("design:type", Array)
], BatchCreateCitationDto.prototype, "rows", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], BatchCreateCitationDto.prototype, "project_id", void 0);
class UpdateCitationDto {
}
exports.UpdateCitationDto = UpdateCitationDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(citations_service_1.CITATION_SOURCES),
    __metadata("design:type", String)
], UpdateCitationDto.prototype, "source", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateCitationDto.prototype, "query", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateCitationDto.prototype, "cited_url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateCitationDto.prototype, "snippet", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(citations_service_1.CITATION_STATUSES),
    __metadata("design:type", String)
], UpdateCitationDto.prototype, "status", void 0);
let CitationsController = class CitationsController {
    constructor(citations) {
        this.citations = citations;
    }
    list(projectId, source, status, q) {
        return this.citations.list(projectId ? Number(projectId) : undefined, source || undefined, status || undefined, q || undefined);
    }
    stats(projectId) {
        return this.citations.stats(projectId ? Number(projectId) : undefined);
    }
    create(dto) {
        return this.citations.create(dto);
    }
    batch(dto) {
        return this.citations.batch(dto.rows, dto.project_id);
    }
    update(id, dto) {
        return this.citations.update(id, dto);
    }
    remove(id) {
        return this.citations.remove(id);
    }
};
exports.CitationsController = CitationsController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Query)('project_id')),
    __param(1, (0, common_1.Query)('source')),
    __param(2, (0, common_1.Query)('status')),
    __param(3, (0, common_1.Query)('q')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String, String]),
    __metadata("design:returntype", void 0)
], CitationsController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('stats'),
    __param(0, (0, common_1.Query)('project_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], CitationsController.prototype, "stats", null);
__decorate([
    (0, common_1.Post)(),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [CreateCitationDto]),
    __metadata("design:returntype", void 0)
], CitationsController.prototype, "create", null);
__decorate([
    (0, common_1.Post)('batch'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [BatchCreateCitationDto]),
    __metadata("design:returntype", void 0)
], CitationsController.prototype, "batch", null);
__decorate([
    (0, common_1.Patch)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, UpdateCitationDto]),
    __metadata("design:returntype", void 0)
], CitationsController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", void 0)
], CitationsController.prototype, "remove", null);
exports.CitationsController = CitationsController = __decorate([
    (0, common_1.Controller)('citations'),
    __metadata("design:paramtypes", [citations_service_1.CitationsService])
], CitationsController);
//# sourceMappingURL=citations.controller.js.map