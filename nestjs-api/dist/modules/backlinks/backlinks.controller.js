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
exports.BacklinksController = exports.UpdateBacklinkDto = exports.CheckBacklinkDto = exports.BatchCreateBacklinkDto = exports.BatchRowDto = exports.CreateBacklinkDto = void 0;
const common_1 = require("@nestjs/common");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const backlinks_service_1 = require("./backlinks.service");
class CreateBacklinkDto {
}
exports.CreateBacklinkDto = CreateBacklinkDto;
__decorate([
    (0, class_validator_1.IsUrl)({ require_tld: false }),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CreateBacklinkDto.prototype, "source_url", void 0);
__decorate([
    (0, class_validator_1.IsUrl)({ require_tld: false }),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CreateBacklinkDto.prototype, "target_url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateBacklinkDto.prototype, "referring_domain", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateBacklinkDto.prototype, "anchor_text", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(backlinks_service_1.BACKLINK_STATUSES),
    __metadata("design:type", String)
], CreateBacklinkDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateBacklinkDto.prototype, "notes", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreateBacklinkDto.prototype, "project_id", void 0);
class BatchRowDto {
}
exports.BatchRowDto = BatchRowDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "source_url", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "target_url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "referring_domain", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "anchor_text", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], BatchRowDto.prototype, "notes", void 0);
class BatchCreateBacklinkDto {
}
exports.BatchCreateBacklinkDto = BatchCreateBacklinkDto;
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => BatchRowDto),
    __metadata("design:type", Array)
], BatchCreateBacklinkDto.prototype, "rows", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], BatchCreateBacklinkDto.prototype, "project_id", void 0);
class CheckBacklinkDto {
}
exports.CheckBacklinkDto = CheckBacklinkDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)({ each: true }),
    __metadata("design:type", Array)
], CheckBacklinkDto.prototype, "ids", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CheckBacklinkDto.prototype, "project_id", void 0);
class UpdateBacklinkDto {
}
exports.UpdateBacklinkDto = UpdateBacklinkDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(backlinks_service_1.BACKLINK_STATUSES),
    __metadata("design:type", String)
], UpdateBacklinkDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateBacklinkDto.prototype, "referring_domain", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateBacklinkDto.prototype, "anchor_text", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateBacklinkDto.prototype, "notes", void 0);
let BacklinksController = class BacklinksController {
    constructor(backlinks) {
        this.backlinks = backlinks;
    }
    list(projectId, status, domain, q) {
        return this.backlinks.list(projectId ? Number(projectId) : undefined, status || undefined, domain || undefined, q || undefined);
    }
    stats(projectId) {
        return this.backlinks.stats(projectId ? Number(projectId) : undefined);
    }
    create(dto) {
        return this.backlinks.create(dto);
    }
    batch(dto) {
        return this.backlinks.batch(dto.rows, dto.project_id);
    }
    check(dto) {
        return this.backlinks.check(dto.ids, dto.project_id);
    }
    update(id, dto) {
        return this.backlinks.update(id, dto);
    }
    remove(id) {
        return this.backlinks.remove(id);
    }
};
exports.BacklinksController = BacklinksController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Query)('project_id')),
    __param(1, (0, common_1.Query)('status')),
    __param(2, (0, common_1.Query)('domain')),
    __param(3, (0, common_1.Query)('q')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, String, String]),
    __metadata("design:returntype", void 0)
], BacklinksController.prototype, "list", null);
__decorate([
    (0, common_1.Get)('stats'),
    __param(0, (0, common_1.Query)('project_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], BacklinksController.prototype, "stats", null);
__decorate([
    (0, common_1.Post)(),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [CreateBacklinkDto]),
    __metadata("design:returntype", void 0)
], BacklinksController.prototype, "create", null);
__decorate([
    (0, common_1.Post)('batch'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [BatchCreateBacklinkDto]),
    __metadata("design:returntype", void 0)
], BacklinksController.prototype, "batch", null);
__decorate([
    (0, common_1.Post)('check'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [CheckBacklinkDto]),
    __metadata("design:returntype", void 0)
], BacklinksController.prototype, "check", null);
__decorate([
    (0, common_1.Patch)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, UpdateBacklinkDto]),
    __metadata("design:returntype", void 0)
], BacklinksController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", void 0)
], BacklinksController.prototype, "remove", null);
exports.BacklinksController = BacklinksController = __decorate([
    (0, common_1.Controller)('backlinks'),
    __metadata("design:paramtypes", [backlinks_service_1.BacklinksService])
], BacklinksController);
//# sourceMappingURL=backlinks.controller.js.map