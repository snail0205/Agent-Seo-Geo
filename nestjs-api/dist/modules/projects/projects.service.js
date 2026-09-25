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
exports.ProjectsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const project_access_service_1 = require("./project-access.service");
let ProjectsService = class ProjectsService {
    constructor(projects, access) {
        this.projects = projects;
        this.access = access;
    }
    async list(user) {
        if (!user)
            return this.projects.find({ order: { id: 'DESC' } });
        const ids = await this.access.visibleProjectIds(user);
        if (ids === null)
            return this.projects.find({ order: { id: 'DESC' } });
        if (ids.length === 0)
            return [];
        return this.projects.find({ where: { id: (0, typeorm_2.In)(ids) }, order: { id: 'DESC' } });
    }
    async create(dto, user) {
        const project = this.projects.create({
            name: dto.name,
            domain: dto.domain || null,
            language: dto.language || 'en',
            ownerId: user && user.id > 0 ? user.id : null,
        });
        const saved = await this.projects.save(project);
        if (saved.ownerId != null)
            await this.access.ensureOwnerMember(saved.id, saved.ownerId);
        return saved;
    }
    async findById(id) {
        const project = await this.projects.findOne({ where: { id } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
        return project;
    }
    async update(id, dto, user) {
        const project = await this.projects.findOne({ where: { id } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
        if (user)
            await this.access.assertManage(user, id);
        if (dto.name !== undefined)
            project.name = dto.name;
        if (dto.domain !== undefined)
            project.domain = dto.domain || null;
        if (dto.language !== undefined)
            project.language = dto.language;
        return this.projects.save(project);
    }
    async remove(id, user) {
        const project = await this.projects.findOne({ where: { id } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
        if (user)
            await this.access.assertManage(user, id);
        await this.projects.remove(project);
        return { id };
    }
    async findOrCreateDefault(name = '默认项目') {
        const existing = await this.projects.findOne({ where: { name } });
        if (existing)
            return existing;
        return this.create({ name });
    }
};
exports.ProjectsService = ProjectsService;
exports.ProjectsService = ProjectsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Project)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        project_access_service_1.ProjectAccessService])
], ProjectsService);
//# sourceMappingURL=projects.service.js.map