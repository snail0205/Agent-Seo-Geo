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
exports.ProjectAccessService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
let ProjectAccessService = class ProjectAccessService {
    constructor(projects, members, users) {
        this.projects = projects;
        this.members = members;
        this.users = users;
    }
    isGlobalAdmin(user) {
        return !!user && user.role === 'admin';
    }
    async roleOf(user, projectId) {
        const project = await this.projects.findOne({ where: { id: projectId } });
        if (!project)
            return null;
        if (this.isGlobalAdmin(user))
            return 'owner';
        if (project.ownerId === user.id)
            return 'owner';
        if (project.ownerId == null)
            return 'editor';
        const member = await this.members.findOne({ where: { projectId, userId: user.id } });
        const role = member?.role ?? null;
        return role;
    }
    async canRead(user, projectId) {
        return (await this.roleOf(user, projectId)) !== null;
    }
    async canWrite(user, projectId) {
        const role = await this.roleOf(user, projectId);
        return role === 'owner' || role === 'editor';
    }
    async assertRead(user, projectId) {
        if (!(await this.canRead(user, projectId))) {
            throw new common_1.ForbiddenException('没有该项目的访问权限');
        }
    }
    async assertWrite(user, projectId) {
        if (!(await this.canWrite(user, projectId))) {
            throw new common_1.ForbiddenException('没有该项目的写入权限(需要 editor 或 owner)');
        }
    }
    async assertManage(user, projectId) {
        const project = await this.projects.findOne({ where: { id: projectId } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
        if (this.isGlobalAdmin(user) || project.ownerId === user.id)
            return;
        const member = await this.members.findOne({ where: { projectId, userId: user.id } });
        if (member?.role === 'owner')
            return;
        throw new common_1.ForbiddenException('仅项目归属人或管理员可管理该项目');
    }
    async visibleProjectIds(user) {
        if (this.isGlobalAdmin(user))
            return null;
        const owned = await this.projects.find({ where: { ownerId: user.id }, select: ['id'] });
        const shared = await this.projects.find({ where: { ownerId: (0, typeorm_2.IsNull)() }, select: ['id'] });
        const memberRows = await this.members.find({ where: { userId: user.id }, select: ['projectId'] });
        return [
            ...new Set([...owned.map((p) => p.id), ...shared.map((p) => p.id), ...memberRows.map((m) => m.projectId)]),
        ];
    }
    async listMembers(projectId) {
        const project = await this.projects.findOne({ where: { id: projectId } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
        const rows = await this.members.find({ where: { projectId }, order: { id: 'ASC' } });
        const users = rows.length
            ? await this.users.find({ where: { id: (0, typeorm_2.In)(rows.map((r) => r.userId)) } })
            : [];
        const byId = new Map(users.map((u) => [u.id, u]));
        const list = rows
            .filter((r) => byId.has(r.userId))
            .map((r) => ({
            userId: r.userId,
            account: byId.get(r.userId)?.email ?? '',
            displayName: byId.get(r.userId)?.displayName ?? null,
            role: r.role ?? 'editor',
            source: 'member',
        }));
        if (project.ownerId != null) {
            const owner = byId.get(project.ownerId) ?? (await this.users.findOne({ where: { id: project.ownerId } }));
            if (owner) {
                const existing = list.find((x) => x.userId === owner.id);
                if (existing)
                    existing.role = 'owner';
                else
                    list.unshift({
                        userId: owner.id,
                        account: owner.email,
                        displayName: owner.displayName,
                        role: 'owner',
                        source: 'owner',
                    });
            }
        }
        return list;
    }
    async upsertMember(projectId, userId, role) {
        const project = await this.projects.findOne({ where: { id: projectId } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
        if (project.ownerId === userId) {
            throw new common_1.ForbiddenException('该用户是项目归属人,角色不可修改');
        }
        const user = await this.users.findOne({ where: { id: userId } });
        if (!user)
            throw new common_1.NotFoundException('用户不存在');
        const existing = await this.members.findOne({ where: { projectId, userId } });
        if (existing) {
            existing.role = role;
            await this.members.save(existing);
        }
        else {
            await this.members.save(this.members.create({ projectId, userId, role }));
        }
        return { userId, role };
    }
    async removeMember(projectId, userId) {
        const project = await this.projects.findOne({ where: { id: projectId } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
        if (project.ownerId === userId) {
            throw new common_1.ForbiddenException('不能移除项目归属人');
        }
        const res = await this.members.delete({ projectId, userId });
        return { userId, removed: (res.affected ?? 0) > 0 };
    }
    async ensureOwnerMember(projectId, userId) {
        const existing = await this.members.findOne({ where: { projectId, userId } });
        if (!existing)
            await this.members.save(this.members.create({ projectId, userId, role: 'owner' }));
    }
};
exports.ProjectAccessService = ProjectAccessService;
exports.ProjectAccessService = ProjectAccessService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Project)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.ProjectMember)),
    __param(2, (0, typeorm_1.InjectRepository)(entities_1.User)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository])
], ProjectAccessService);
//# sourceMappingURL=project-access.service.js.map