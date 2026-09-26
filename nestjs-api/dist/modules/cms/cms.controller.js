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
var _a, _b, _c, _d, _e, _f, _g, _h, _j;
Object.defineProperty(exports, "__esModule", { value: true });
exports.CmsController = exports.PublishArticleDto = exports.CmsProjectRefDto = exports.UpdateCmsSiteDto = exports.CreateCmsSiteDto = void 0;
const common_1 = require("@nestjs/common");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const project_access_service_1 = require("../projects/project-access.service");
const cms_service_1 = require("./cms.service");
const KIND_VALUES = ['internal', 'wordpress', 'webhook'];
const DISCLOSURE_VALUES = ['none', 'meta', 'jsonld', 'visible'];
class CreateCmsSiteDto {
}
exports.CreateCmsSiteDto = CreateCmsSiteDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CreateCmsSiteDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    (0, class_validator_1.MaxLength)(128),
    __metadata("design:type", String)
], CreateCmsSiteDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsIn)(KIND_VALUES),
    __metadata("design:type", String)
], CreateCmsSiteDto.prototype, "kind", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(512),
    __metadata("design:type", String)
], CreateCmsSiteDto.prototype, "base_url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", String)
], CreateCmsSiteDto.prototype, "username", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1024),
    __metadata("design:type", String)
], CreateCmsSiteDto.prototype, "secret", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['draft', 'publish']),
    __metadata("design:type", String)
], CreateCmsSiteDto.prototype, "default_status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(DISCLOSURE_VALUES),
    __metadata("design:type", String)
], CreateCmsSiteDto.prototype, "ai_disclosure", void 0);
class UpdateCmsSiteDto {
}
exports.UpdateCmsSiteDto = UpdateCmsSiteDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], UpdateCmsSiteDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(128),
    __metadata("design:type", String)
], UpdateCmsSiteDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(512),
    __metadata("design:type", String)
], UpdateCmsSiteDto.prototype, "base_url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(255),
    __metadata("design:type", String)
], UpdateCmsSiteDto.prototype, "username", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(1024),
    __metadata("design:type", String)
], UpdateCmsSiteDto.prototype, "secret", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['draft', 'publish']),
    __metadata("design:type", String)
], UpdateCmsSiteDto.prototype, "default_status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(DISCLOSURE_VALUES),
    __metadata("design:type", String)
], UpdateCmsSiteDto.prototype, "ai_disclosure", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateCmsSiteDto.prototype, "is_active", void 0);
class CmsProjectRefDto {
}
exports.CmsProjectRefDto = CmsProjectRefDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CmsProjectRefDto.prototype, "project_id", void 0);
class PublishArticleDto {
}
exports.PublishArticleDto = PublishArticleDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], PublishArticleDto.prototype, "project_id", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], PublishArticleDto.prototype, "article_id", void 0);
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], PublishArticleDto.prototype, "site_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['draft', 'publish']),
    __metadata("design:type", String)
], PublishArticleDto.prototype, "status", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(128),
    __metadata("design:type", String)
], PublishArticleDto.prototype, "slug", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(DISCLOSURE_VALUES),
    __metadata("design:type", String)
], PublishArticleDto.prototype, "ai_disclosure", void 0);
let CmsController = class CmsController {
    constructor(cms, access) {
        this.cms = cms;
        this.access = access;
    }
    async listSites(projectId, req) {
        const pid = this.requireProjectId(projectId);
        if (req.user)
            await this.access.assertRead(req.user, pid);
        return this.cms.listSites(pid);
    }
    async createSite(dto, req) {
        if (req.user)
            await this.access.assertManage(req.user, dto.project_id);
        return this.cms.createSite(dto.project_id, dto);
    }
    async updateSite(id, dto, req) {
        if (req.user)
            await this.access.assertManage(req.user, dto.project_id);
        return this.cms.updateSite(id, dto);
    }
    async removeSite(id, projectId, req) {
        const pid = this.requireProjectId(projectId);
        if (req.user)
            await this.access.assertManage(req.user, pid);
        return this.cms.removeSite(id);
    }
    async testSite(id, dto, req) {
        if (req.user)
            await this.access.assertManage(req.user, dto.project_id);
        return this.cms.testSite(id);
    }
    async siteDisclosure(id, projectId, req) {
        const pid = this.requireProjectId(projectId);
        if (req.user)
            await this.access.assertRead(req.user, pid);
        return this.cms.siteDisclosure(id);
    }
    async publish(dto, req) {
        if (req.user)
            await this.access.assertWrite(req.user, dto.project_id);
        return this.cms.publishArticle({
            articleId: dto.article_id,
            siteId: dto.site_id,
            status: dto.status,
            slug: dto.slug,
            ai_disclosure: dto.ai_disclosure,
        });
    }
    async records(projectId, limit, req) {
        const pid = this.requireProjectId(projectId);
        if (req.user)
            await this.access.assertRead(req.user, pid);
        return this.cms.projectRecords(pid, limit ? Number(limit) : 50);
    }
    async articleRecords(articleId, projectId, req) {
        const pid = this.requireProjectId(projectId);
        if (req.user)
            await this.access.assertRead(req.user, pid);
        return this.cms.articleRecords(articleId);
    }
    requireProjectId(raw) {
        const pid = Number(raw);
        if (!Number.isFinite(pid) || pid <= 0)
            throw new common_1.BadRequestException('缺少 project_id');
        return pid;
    }
};
exports.CmsController = CmsController;
__decorate([
    (0, common_1.Get)('sites'),
    __param(0, (0, common_1.Query)('project_id')),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, typeof (_a = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _a : Object]),
    __metadata("design:returntype", Promise)
], CmsController.prototype, "listSites", null);
__decorate([
    (0, common_1.Post)('sites'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [CreateCmsSiteDto, typeof (_b = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _b : Object]),
    __metadata("design:returntype", Promise)
], CmsController.prototype, "createSite", null);
__decorate([
    (0, common_1.Patch)('sites/:id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, UpdateCmsSiteDto, typeof (_c = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _c : Object]),
    __metadata("design:returntype", Promise)
], CmsController.prototype, "updateSite", null);
__decorate([
    (0, common_1.Delete)('sites/:id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Query)('project_id')),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, String, typeof (_d = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _d : Object]),
    __metadata("design:returntype", Promise)
], CmsController.prototype, "removeSite", null);
__decorate([
    (0, common_1.Post)('sites/:id/test'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, CmsProjectRefDto, typeof (_e = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _e : Object]),
    __metadata("design:returntype", Promise)
], CmsController.prototype, "testSite", null);
__decorate([
    (0, common_1.Get)('sites/:id/disclosure'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Query)('project_id')),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, String, typeof (_f = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _f : Object]),
    __metadata("design:returntype", Promise)
], CmsController.prototype, "siteDisclosure", null);
__decorate([
    (0, common_1.Post)('publish'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [PublishArticleDto, typeof (_g = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _g : Object]),
    __metadata("design:returntype", Promise)
], CmsController.prototype, "publish", null);
__decorate([
    (0, common_1.Get)('records'),
    __param(0, (0, common_1.Query)('project_id')),
    __param(1, (0, common_1.Query)('limit')),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String, String, typeof (_h = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _h : Object]),
    __metadata("design:returntype", Promise)
], CmsController.prototype, "records", null);
__decorate([
    (0, common_1.Get)('records/article/:articleId'),
    __param(0, (0, common_1.Param)('articleId', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Query)('project_id')),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, String, typeof (_j = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _j : Object]),
    __metadata("design:returntype", Promise)
], CmsController.prototype, "articleRecords", null);
exports.CmsController = CmsController = __decorate([
    (0, common_1.Controller)('cms'),
    __metadata("design:paramtypes", [cms_service_1.CmsService,
        project_access_service_1.ProjectAccessService])
], CmsController);
//# sourceMappingURL=cms.controller.js.map