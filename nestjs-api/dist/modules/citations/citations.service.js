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
exports.CitationsService = exports.CITATION_STATUSES = exports.CITATION_SOURCES = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const projects_service_1 = require("../projects/projects.service");
exports.CITATION_SOURCES = ['perplexity', 'chatgpt', 'gemini', 'other'];
exports.CITATION_STATUSES = ['visible', 'missing'];
let CitationsService = class CitationsService {
    constructor(citations, projects) {
        this.citations = citations;
        this.projects = projects;
    }
    async list(projectId, source, status, q) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const qb = this.citations
            .createQueryBuilder('c')
            .where('c.project_id = :pid', { pid: project.id });
        if (source)
            qb.andWhere('c.source = :source', { source });
        if (status)
            qb.andWhere('c.status = :status', { status });
        if (q) {
            qb.andWhere('(c.query ILIKE :q OR c.cited_url ILIKE :q OR c.snippet ILIKE :q)', { q: `%${q}%` });
        }
        qb.orderBy('c.id', 'DESC').take(500);
        const rows = await qb.getMany();
        return rows.map((r) => this.toClient(r));
    }
    async stats(projectId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const rows = await this.citations.find({ where: { project: { id: project.id } } });
        const bySourceMap = new Map();
        const urlCount = new Map();
        let visible = 0;
        let missing = 0;
        for (const r of rows) {
            const entry = bySourceMap.get(r.source) ?? { source: r.source, total: 0, visible: 0 };
            entry.total++;
            if (r.status === 'missing')
                missing++;
            else {
                visible++;
                entry.visible++;
            }
            bySourceMap.set(r.source, entry);
            const url = (r.citedUrl || '').trim();
            if (url && r.status !== 'missing')
                urlCount.set(url, (urlCount.get(url) ?? 0) + 1);
        }
        const total = rows.length;
        const bySource = [...bySourceMap.values()]
            .map((s) => ({ ...s, rate: s.total ? Math.round((s.visible / s.total) * 100) : 0 }))
            .sort((a, b) => b.total - a.total);
        const topUrls = [...urlCount.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 10)
            .map(([url, count]) => ({ url, count }));
        return {
            total,
            visible,
            missing,
            visibilityRate: total ? Math.round((visible / total) * 100) : 0,
            bySource,
            topUrls,
        };
    }
    async create(dto) {
        if (!exports.CITATION_SOURCES.includes(dto.source)) {
            throw new common_1.BadRequestException(`来源无效,应为 ${exports.CITATION_SOURCES.join(' / ')}`);
        }
        if (dto.status && !exports.CITATION_STATUSES.includes(dto.status)) {
            throw new common_1.BadRequestException(`状态无效,应为 ${exports.CITATION_STATUSES.join(' / ')}`);
        }
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const row = this.citations.create({
            project,
            source: dto.source,
            query: dto.query,
            citedUrl: dto.cited_url || null,
            snippet: dto.snippet ?? null,
            status: dto.status || (dto.cited_url ? 'visible' : 'missing'),
            foundAt: new Date(),
        });
        return this.toClient(await this.citations.save(row));
    }
    async batch(rows, projectId) {
        const created = [];
        const failed = [];
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            try {
                if (!row?.source)
                    throw new Error('缺少来源(source)');
                if (!row?.query?.trim())
                    throw new Error('缺少查询语句(query)');
                created.push(await this.create({
                    source: row.source,
                    query: row.query.trim(),
                    cited_url: row.cited_url || undefined,
                    snippet: row.snippet || undefined,
                    status: row.status || undefined,
                    project_id: row.project_id ?? projectId,
                }));
            }
            catch (e) {
                failed.push({ index: i, error: e instanceof Error ? e.message : String(e) });
            }
        }
        return { created, failed, total: rows.length };
    }
    async update(id, dto) {
        const row = await this.citations.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('引用记录不存在');
        if (dto.source !== undefined)
            row.source = dto.source;
        if (dto.query !== undefined)
            row.query = dto.query;
        if (dto.cited_url !== undefined)
            row.citedUrl = dto.cited_url || null;
        if (dto.snippet !== undefined)
            row.snippet = dto.snippet;
        if (dto.status !== undefined)
            row.status = dto.status;
        return this.toClient(await this.citations.save(row));
    }
    async remove(id) {
        const row = await this.citations.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('引用记录不存在');
        await this.citations.remove(row);
        return { id };
    }
    toClient(r) {
        return {
            id: r.id,
            source: r.source,
            query: r.query,
            citedUrl: r.citedUrl,
            snippet: r.snippet,
            status: r.status,
            foundAt: r.foundAt,
            createdAt: r.createdAt,
        };
    }
};
exports.CitationsService = CitationsService;
exports.CitationsService = CitationsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Citation)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        projects_service_1.ProjectsService])
], CitationsService);
//# sourceMappingURL=citations.service.js.map