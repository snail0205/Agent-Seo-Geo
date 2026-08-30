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
let ProjectsService = class ProjectsService {
    constructor(projects) {
        this.projects = projects;
    }
    list() {
        return this.projects.find({ order: { id: 'DESC' } });
    }
    async create(dto) {
        const project = this.projects.create({
            name: dto.name,
            domain: dto.domain || null,
            language: dto.language || 'en',
        });
        return this.projects.save(project);
    }
    async findById(id) {
        const project = await this.projects.findOne({ where: { id } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
        return project;
    }
    async update(id, dto) {
        const project = await this.projects.findOne({ where: { id } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
        if (dto.name !== undefined)
            project.name = dto.name;
        if (dto.domain !== undefined)
            project.domain = dto.domain || null;
        if (dto.language !== undefined)
            project.language = dto.language;
        return this.projects.save(project);
    }
    async remove(id) {
        const project = await this.projects.findOne({ where: { id } });
        if (!project)
            throw new common_1.NotFoundException('项目不存在');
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
    __metadata("design:paramtypes", [typeorm_2.Repository])
], ProjectsService);
//# sourceMappingURL=projects.service.js.map