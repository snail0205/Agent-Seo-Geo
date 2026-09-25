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
var _a, _b, _c, _d, _e, _f, _g, _h;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProjectsController = exports.SetMemberRoleDto = exports.AddMemberDto = exports.UpdateProjectDto = exports.CreateProjectDto = void 0;
const common_1 = require("@nestjs/common");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const auth_service_1 = require("../auth/auth.service");
const project_access_service_1 = require("./project-access.service");
const projects_service_1 = require("./projects.service");
class CreateProjectDto {
}
exports.CreateProjectDto = CreateProjectDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CreateProjectDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateProjectDto.prototype, "domain", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateProjectDto.prototype, "language", void 0);
class UpdateProjectDto {
}
exports.UpdateProjectDto = UpdateProjectDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], UpdateProjectDto.prototype, "name", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateProjectDto.prototype, "domain", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateProjectDto.prototype, "language", void 0);
class AddMemberDto {
}
exports.AddMemberDto = AddMemberDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], AddMemberDto.prototype, "user_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], AddMemberDto.prototype, "account", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsIn)(['editor', 'viewer']),
    __metadata("design:type", String)
], AddMemberDto.prototype, "role", void 0);
class SetMemberRoleDto {
}
exports.SetMemberRoleDto = SetMemberRoleDto;
__decorate([
    (0, class_validator_1.IsIn)(['editor', 'viewer']),
    __metadata("design:type", String)
], SetMemberRoleDto.prototype, "role", void 0);
let ProjectsController = class ProjectsController {
    constructor(projects, access, auth) {
        this.projects = projects;
        this.access = access;
        this.auth = auth;
    }
    list(req) {
        return this.projects.list(req.user);
    }
    create(dto, req) {
        return this.projects.create(dto, req.user);
    }
    update(id, dto, req) {
        return this.projects.update(id, dto, req.user);
    }
    remove(id, req) {
        return this.projects.remove(id, req.user);
    }
    async members(id, req) {
        if (req.user)
            await this.access.assertRead(req.user, id);
        return this.access.listMembers(id);
    }
    async addMember(id, dto, req) {
        if (req.user)
            await this.access.assertManage(req.user, id);
        let userId = dto.user_id;
        if (userId == null && dto.account) {
            const found = await this.auth.findByAccount(dto.account);
            if (!found)
                throw new common_1.NotFoundException('该账号不存在');
            userId = found.id;
        }
        if (userId == null)
            throw new common_1.BadRequestException('请提供 user_id 或 account');
        return this.access.upsertMember(id, userId, dto.role ?? 'editor');
    }
    async setMemberRole(id, userId, dto, req) {
        if (req.user)
            await this.access.assertManage(req.user, id);
        return this.access.upsertMember(id, userId, dto.role);
    }
    async removeMember(id, userId, req) {
        if (req.user)
            await this.access.assertManage(req.user, id);
        return this.access.removeMember(id, userId);
    }
};
exports.ProjectsController = ProjectsController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [typeof (_a = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _a : Object]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "list", null);
__decorate([
    (0, common_1.Post)(),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [CreateProjectDto, typeof (_b = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _b : Object]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "create", null);
__decorate([
    (0, common_1.Patch)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, UpdateProjectDto, typeof (_c = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _c : Object]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, typeof (_d = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _d : Object]),
    __metadata("design:returntype", void 0)
], ProjectsController.prototype, "remove", null);
__decorate([
    (0, common_1.Get)(':id/members'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, typeof (_e = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _e : Object]),
    __metadata("design:returntype", Promise)
], ProjectsController.prototype, "members", null);
__decorate([
    (0, common_1.Post)(':id/members'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, AddMemberDto, typeof (_f = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _f : Object]),
    __metadata("design:returntype", Promise)
], ProjectsController.prototype, "addMember", null);
__decorate([
    (0, common_1.Patch)(':id/members/:userId'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Param)('userId', common_1.ParseIntPipe)),
    __param(2, (0, common_1.Body)()),
    __param(3, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, Number, SetMemberRoleDto, typeof (_g = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _g : Object]),
    __metadata("design:returntype", Promise)
], ProjectsController.prototype, "setMemberRole", null);
__decorate([
    (0, common_1.Delete)(':id/members/:userId'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Param)('userId', common_1.ParseIntPipe)),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, Number, typeof (_h = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _h : Object]),
    __metadata("design:returntype", Promise)
], ProjectsController.prototype, "removeMember", null);
exports.ProjectsController = ProjectsController = __decorate([
    (0, common_1.Controller)('projects'),
    __metadata("design:paramtypes", [projects_service_1.ProjectsService,
        project_access_service_1.ProjectAccessService,
        auth_service_1.AuthService])
], ProjectsController);
//# sourceMappingURL=projects.controller.js.map