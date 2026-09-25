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
exports.ResourceScopeService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
let ResourceScopeService = class ResourceScopeService {
    constructor(articles, audits, backlinks, competitors, citations, tasks) {
        this.articles = articles;
        this.audits = audits;
        this.backlinks = backlinks;
        this.competitors = competitors;
        this.citations = citations;
        this.tasks = tasks;
    }
    static supports(resource) {
        return ['articles', 'audits', 'backlinks', 'competitors', 'citations', 'tasks'].includes(resource);
    }
    async projectIdOf(resource, id) {
        if (!Number.isFinite(id) || id <= 0)
            return null;
        switch (resource) {
            case 'articles': {
                const row = await this.articles.findOne({ where: { id }, relations: { project: true } });
                return row?.project?.id ?? null;
            }
            case 'audits': {
                const row = await this.audits.findOne({ where: { id }, relations: { project: true } });
                return row?.project?.id ?? null;
            }
            case 'backlinks': {
                const row = await this.backlinks.findOne({ where: { id }, relations: { project: true } });
                return row?.project?.id ?? null;
            }
            case 'competitors': {
                const row = await this.competitors.findOne({ where: { id }, relations: { project: true } });
                return row?.project?.id ?? null;
            }
            case 'citations': {
                const row = await this.citations.findOne({ where: { id }, relations: { project: true } });
                return row?.project?.id ?? null;
            }
            case 'tasks': {
                const row = await this.tasks.findOne({ where: { id } });
                const pid = Number(row?.inputJson?.project_id);
                return Number.isFinite(pid) && pid > 0 ? pid : null;
            }
            default:
                return null;
        }
    }
};
exports.ResourceScopeService = ResourceScopeService;
exports.ResourceScopeService = ResourceScopeService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Article)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.AuditReport)),
    __param(2, (0, typeorm_1.InjectRepository)(entities_1.Backlink)),
    __param(3, (0, typeorm_1.InjectRepository)(entities_1.Competitor)),
    __param(4, (0, typeorm_1.InjectRepository)(entities_1.Citation)),
    __param(5, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository])
], ResourceScopeService);
//# sourceMappingURL=resource-scope.service.js.map