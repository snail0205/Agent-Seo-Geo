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
var ProjectScopeGuard_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProjectScopeGuard = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const auth_decorators_1 = require("../../common/auth.decorators");
const project_access_service_1 = require("./project-access.service");
const resource_scope_service_1 = require("./resource-scope.service");
let ProjectScopeGuard = ProjectScopeGuard_1 = class ProjectScopeGuard {
    constructor(reflector, access, resources) {
        this.reflector = reflector;
        this.access = access;
        this.resources = resources;
    }
    async canActivate(context) {
        const target = [context.getHandler(), context.getClass()];
        if (this.reflector.getAllAndOverride(auth_decorators_1.IS_PUBLIC_KEY, target))
            return true;
        const req = context.switchToHttp().getRequest();
        const user = req.user;
        if (!user || user.role === 'admin')
            return true;
        const path = this.normalizePath(req);
        if (ProjectScopeGuard_1.PROJECT_FREE_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`)))
            return true;
        const projectId = await this.resolveProjectId(req, path);
        if (projectId == null) {
            throw new common_1.ForbiddenException(`该请求缺少项目上下文,无法判定权限(普通成员请指定 project_id;路径 ${path})`);
        }
        const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());
        if (isWrite)
            await this.access.assertWrite(user, projectId);
        else
            await this.access.assertRead(user, projectId);
        return true;
    }
    normalizePath(req) {
        const raw = req.originalUrl || req.url || req.path || '/';
        const path = raw.split('?')[0].replace(/\/+$/, '');
        return path === '' ? '/' : path;
    }
    async resolveProjectId(req, path) {
        const body = req.body;
        const query = req.query;
        const direct = body?.project_id ?? query?.project_id ?? query?.projectId ?? null;
        if (direct != null && direct !== '') {
            const n = Number(direct);
            if (Number.isFinite(n))
                return n;
        }
        const m = /^\/api\/([a-z-]+)\/(\d+)(?:\/|$)/.exec(path);
        if (!m)
            return null;
        const [, resource, idRaw] = m;
        if (!resource_scope_service_1.ResourceScopeService.supports(resource))
            return null;
        return this.resources.projectIdOf(resource, Number(idRaw));
    }
};
exports.ProjectScopeGuard = ProjectScopeGuard;
ProjectScopeGuard.PROJECT_FREE_PREFIXES = ['/api/auth', '/api/projects'];
exports.ProjectScopeGuard = ProjectScopeGuard = ProjectScopeGuard_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [core_1.Reflector,
        project_access_service_1.ProjectAccessService,
        resource_scope_service_1.ResourceScopeService])
], ProjectScopeGuard);
//# sourceMappingURL=project-scope.guard.js.map