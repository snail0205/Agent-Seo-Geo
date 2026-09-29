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
exports.BacklinksService = exports.BACKLINK_STATUSES = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const task_progress_service_1 = require("../../common/task-progress.service");
const crawl_policy_1 = require("../../common/crawl-policy");
const projects_service_1 = require("../projects/projects.service");
exports.BACKLINK_STATUSES = ['live', 'nofollow', 'pending', 'lost'];
let BacklinksService = class BacklinksService {
    constructor(backlinks, projects, progress) {
        this.backlinks = backlinks;
        this.projects = projects;
        this.progress = progress;
    }
    async list(projectId, status, domain, q) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const qb = this.backlinks
            .createQueryBuilder('b')
            .where('b.project_id = :pid', { pid: project.id });
        if (status)
            qb.andWhere('b.status = :status', { status });
        if (domain)
            qb.andWhere('b.referring_domain ILIKE :domain', { domain: `%${domain}%` });
        if (q) {
            qb.andWhere('(b.source_url ILIKE :q OR b.target_url ILIKE :q OR b.anchor_text ILIKE :q OR b.notes ILIKE :q)', { q: `%${q}%` });
        }
        qb.orderBy('b.id', 'DESC').take(500);
        const rows = await qb.getMany();
        return rows.map((r) => this.toClient(r));
    }
    async stats(projectId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const rows = await this.backlinks.find({ where: { project: { id: project.id } } });
        const count = { live: 0, nofollow: 0, pending: 0, lost: 0 };
        const domainCount = new Map();
        const anchorCount = new Map();
        for (const r of rows) {
            if (r.status in count)
                count[r.status]++;
            const d = (r.referringDomain || '').trim().toLowerCase();
            if (d)
                domainCount.set(d, (domainCount.get(d) ?? 0) + 1);
            const a = (r.anchorText || '').trim().toLowerCase();
            if (a)
                anchorCount.set(a, (anchorCount.get(a) ?? 0) + 1);
        }
        const topDomains = [...domainCount.entries()]
            .sort((x, y) => y[1] - x[1])
            .slice(0, 10)
            .map(([domain, n]) => ({ domain, count: n }));
        const topAnchors = [...anchorCount.entries()]
            .sort((x, y) => y[1] - x[1])
            .slice(0, 10)
            .map(([anchor, n]) => ({ anchor, count: n }));
        return {
            total: rows.length,
            ...count,
            referringDomains: domainCount.size,
            uniqueAnchors: anchorCount.size,
            topDomains,
            topAnchors,
        };
    }
    async create(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const now = new Date();
        const row = this.backlinks.create({
            project,
            sourceUrl: dto.source_url,
            targetUrl: dto.target_url,
            referringDomain: dto.referring_domain || this.extractDomain(dto.source_url),
            anchorText: dto.anchor_text ?? null,
            status: dto.status || 'live',
            firstSeenAt: now,
            lastSeenAt: now,
            notes: dto.notes ?? null,
        });
        return this.toClient(await this.backlinks.save(row));
    }
    async batch(rows, projectId) {
        const created = [];
        const failed = [];
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            try {
                if (!row?.source_url || !row?.target_url)
                    throw new Error('缺少来源或目标 URL');
                new URL(row.source_url);
                new URL(row.target_url);
                created.push(await this.create({
                    source_url: row.source_url,
                    target_url: row.target_url,
                    referring_domain: row.referring_domain || undefined,
                    anchor_text: row.anchor_text || undefined,
                    status: row.status || 'live',
                    notes: row.notes || undefined,
                    project_id: row.project_id ?? projectId,
                }));
            }
            catch (e) {
                failed.push({ index: i, error: e instanceof Error ? e.message : String(e) });
            }
        }
        return { created, failed, total: rows.length };
    }
    async check(ids, projectId, taskId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const qb = this.backlinks.createQueryBuilder('b').where('b.project_id = :pid', { pid: project.id });
        if (ids && ids.length > 0)
            qb.andWhere('b.id IN (:...ids)', { ids });
        const rows = await qb.getMany();
        const task = taskId
            ? { id: taskId }
            : await this.progress.createRunning({
                taskType: 'backlink_check',
                stage: 'check',
                inputJson: { project_id: project.id, ids: ids ?? null, count: rows.length },
            });
        const started = Date.now();
        try {
            await this.progress.stage(task.id, 'check', 5, `准备检查 ${rows.length} 条外链`);
            const results = [];
            for (const [index, r] of rows.entries()) {
                await this.progress.stage(task.id, 'check', Math.round(5 + (85 * index) / Math.max(1, rows.length)), `${index + 1}/${rows.length}:${r.referringDomain ?? r.sourceUrl}`);
                const { live, error, code } = await this.isBacklinkLive(r.sourceUrl, r.targetUrl);
                r.lastCheckedAt = new Date();
                if (live) {
                    r.checkResult = 'found';
                    if (r.status === 'lost' || r.status === 'pending')
                        r.status = 'live';
                }
                else if (error) {
                    r.checkResult = code ?? 'fetch_failed';
                }
                else {
                    r.checkResult = 'not_found';
                    if (r.status === 'live' || r.status === 'pending' || r.status === 'nofollow')
                        r.status = 'lost';
                }
                await this.backlinks.save(r);
                results.push({ id: r.id, found: live, status: r.status, checkResult: r.checkResult, ...(error ? { error } : {}) });
            }
            const live = results.filter((x) => x.found).length;
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    total: rows.length,
                    live,
                    lost: results.filter((x) => x.checkResult === 'not_found').length,
                    fetchFailed: results.filter((x) => x.checkResult === 'fetch_failed').length,
                    crawlDenied: results.filter((x) => x.checkResult === 'crawl_denied').length,
                    timedOut: results.filter((x) => x.checkResult === 'timeout').length,
                },
                durationMs: Date.now() - started,
            }, `检查完成:存活 ${live}/${rows.length}`);
            return results;
        }
        catch (e) {
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async isBacklinkLive(sourceUrl, targetUrl) {
        let parsed;
        try {
            parsed = new URL(sourceUrl);
        }
        catch {
            return { live: false, error: '来源 URL 无效', code: 'invalid_url' };
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return { live: false, error: '仅支持 http/https 来源', code: 'invalid_url' };
        }
        try {
            const res = await (0, crawl_policy_1.crawlFetch)(sourceUrl, { headers: { accept: 'text/html,*/*' } }, 8000);
            const html = await res.text();
            const target = new URL(targetUrl);
            const candidates = new Set();
            const path = target.pathname === '/' ? '' : target.pathname;
            candidates.add(targetUrl);
            candidates.add(targetUrl.replace(/\/+$/, ''));
            candidates.add(target.origin + path);
            candidates.add(path);
            candidates.add(path.replace(/\/+$/, '') + '/');
            const live = [...candidates].some((c) => c && html.includes(c));
            return { live };
        }
        catch (e) {
            const message = e instanceof Error ? (e.name === 'AbortError' ? '请求超时' : e.message) : String(e);
            if (e instanceof Error && e.name === 'CrawlDeniedError')
                return { live: false, error: message, code: 'crawl_denied' };
            const code = e instanceof Error && e.name === 'AbortError' ? 'timeout' : 'fetch_failed';
            return { live: false, error: message, code };
        }
    }
    async update(id, dto) {
        const row = await this.backlinks.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('外链不存在');
        if (dto.status)
            row.status = dto.status;
        if (dto.referring_domain !== undefined)
            row.referringDomain = dto.referring_domain;
        if (dto.anchor_text !== undefined)
            row.anchorText = dto.anchor_text;
        if (dto.notes !== undefined)
            row.notes = dto.notes;
        row.lastSeenAt = new Date();
        return this.toClient(await this.backlinks.save(row));
    }
    async remove(id) {
        const row = await this.backlinks.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('外链不存在');
        await this.backlinks.remove(row);
        return { id };
    }
    extractDomain(url) {
        try {
            return new URL(url).hostname;
        }
        catch {
            return null;
        }
    }
    toClient(r) {
        return {
            id: r.id,
            sourceUrl: r.sourceUrl,
            targetUrl: r.targetUrl,
            referringDomain: r.referringDomain,
            anchorText: r.anchorText,
            status: r.status,
            firstSeenAt: r.firstSeenAt,
            lastSeenAt: r.lastSeenAt,
            notes: r.notes,
            lastCheckedAt: r.lastCheckedAt,
            checkResult: r.checkResult,
            createdAt: r.createdAt,
        };
    }
};
exports.BacklinksService = BacklinksService;
exports.BacklinksService = BacklinksService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Backlink)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        projects_service_1.ProjectsService,
        task_progress_service_1.TaskProgressService])
], BacklinksService);
//# sourceMappingURL=backlinks.service.js.map