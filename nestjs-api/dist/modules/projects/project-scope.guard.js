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
exports.ProjectScopeGuard = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const auth_decorators_1 = require("../../common/auth.decorators");
const project_access_service_1 = require("./project-access.service");
let ProjectScopeGuard = class ProjectScopeGuard {
    constructor(reflector, access) {
        this.reflector = reflector;
        this.access = access;
    }
    async canActivate(context) {
        const target = [context.getHandler(), context.getClass()];
        if (this.reflector.getAllAndOverride(auth_decorators_1.IS_PUBLIC_KEY, target))
            return true;
        const req = context.switchToHttp().getRequest();
        const user = req.user;
        if (!user || user.role === 'admin')
            return true;
        const projectId = this.extractProjectId(req);
        if (projectId == null)
            return true;
        const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
        if (isWrite)
            await this.access.assertWrite(user, projectId);
        else
            await this.access.assertRead(user, projectId);
        return true;
    }
    extractProjectId(req) {
        const body = req.body;
        const query = req.query;
        const raw = body?.project_id ?? query?.project_id ?? query?.projectId ?? null;
        if (raw == null || raw === '')
            return null;
        const n = Number(raw);
        return Number.isFinite(n) ? n : null;
    }
};
exports.ProjectScopeGuard = ProjectScopeGuard;
exports.ProjectScopeGuard = ProjectScopeGuard = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [core_1.Reflector,
        project_access_service_1.ProjectAccessService])
], ProjectScopeGuard);
//# sourceMappingURL=project-scope.guard.js.map