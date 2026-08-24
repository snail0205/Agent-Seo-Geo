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
exports.ArticlesService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const ai_client_service_1 = require("../../common/ai-client.service");
const projects_service_1 = require("../projects/projects.service");
const REVIEW_FLOW = {
    draft: ['in_review'],
    rejected: ['in_review'],
    in_review: ['approved', 'rejected'],
    approved: ['published'],
    published: [],
};
let ArticlesService = class ArticlesService {
    constructor(articles, tasks, ai, projects) {
        this.articles = articles;
        this.tasks = tasks;
        this.ai = ai;
        this.projects = projects;
    }
    list(projectId) {
        const where = projectId ? { project: { id: projectId } } : {};
        return this.articles.find({
            where,
            order: { id: 'DESC' },
            take: 200,
            relations: { project: true, keyword: true },
        });
    }
    async findOne(id) {
        const article = await this.articles.findOne({ where: { id }, relations: { project: true, keyword: true } });
        if (!article)
            throw new common_1.NotFoundException('文章不存在');
        return article;
    }
    async update(id, dto) {
        const article = await this.findOne(id);
        if (dto.title !== undefined)
            article.title = dto.title;
        if (dto.content_html !== undefined)
            article.contentHtml = dto.content_html;
        if (dto.review_notes !== undefined)
            article.reviewNotes = dto.review_notes;
        await this.articles.save(article);
        return this.findOne(id);
    }
    async remove(id) {
        const article = await this.findOne(id);
        await this.articles.remove(article);
        return { id };
    }
    assertTransition(article, action, ...to) {
        const allowed = REVIEW_FLOW[article.status] ?? [];
        if (!to.some((s) => allowed.includes(s))) {
            throw new common_1.BadRequestException(`当前状态「${article.status}」不允许执行「${action}」`);
        }
    }
    async submitReview(id) {
        const article = await this.findOne(id);
        this.assertTransition(article, '提交审核', 'in_review');
        await this.articles.update(id, { status: 'in_review' });
        return this.findOne(id);
    }
    async approve(id, note) {
        const article = await this.findOne(id);
        this.assertTransition(article, '审核通过', 'approved');
        await this.articles.update(id, {
            status: 'approved',
            reviewNotes: note?.trim() || article.reviewNotes,
            reviewedAt: new Date(),
        });
        return this.findOne(id);
    }
    async reject(id, note) {
        const article = await this.findOne(id);
        this.assertTransition(article, '驳回', 'rejected');
        if (!note?.trim())
            throw new common_1.BadRequestException('驳回必须填写审核意见');
        await this.articles.update(id, {
            status: 'rejected',
            reviewNotes: note.trim(),
            reviewedAt: new Date(),
        });
        return this.findOne(id);
    }
    async publish(id, url) {
        const article = await this.findOne(id);
        this.assertTransition(article, '发布', 'published');
        await this.articles.update(id, {
            status: 'published',
            publishedUrl: url?.trim() || null,
            publishedAt: new Date(),
        });
        return this.findOne(id);
    }
    async generateOutline(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'outline_generate',
            status: 'running',
            stage: 'rag_search',
            inputJson: { keyword: dto.keyword, intent: dto.intent, with_rag: !!dto.with_rag, project_id: project.id },
            startedAt: new Date(),
        }));
        try {
            const start = Date.now();
            let contextChunks = [];
            let ragChunks = 0;
            if (dto.with_rag) {
                try {
                    const rag = await this.ai.searchRag(project.id, dto.keyword, 6);
                    contextChunks = (rag.data?.results ?? []).map((r) => ({
                        source_url: r.source_url,
                        chunk: r.chunk,
                    }));
                    ragChunks = contextChunks.length;
                }
                catch (e) {
                    await this.tasks.update(task.id, { stage: 'rag_search_failed' });
                }
            }
            await this.tasks.update(task.id, { stage: 'llm_call' });
            const res = await this.ai.generateOutline(dto.keyword, dto.intent, contextChunks);
            const outline = res.data.outline;
            await this.tasks.update(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: { title: outline.title, section_count: outline.sections?.length ?? 0, rag_chunks: ragChunks },
                durationMs: Date.now() - start,
                modelProvider: res.data.provider ?? null,
                modelName: res.data.model ?? null,
                finishedAt: new Date(),
            });
            return {
                taskId: task.id,
                projectId: project.id,
                outline,
                ragChunks,
                model: res.data.model ?? null,
                provider: res.data.provider ?? null,
                latencyMs: res.duration_ms ?? Date.now() - start,
            };
        }
        catch (e) {
            await this.tasks.update(task.id, {
                status: 'failed',
                stage: null,
                errorMessage: e instanceof Error ? e.message : String(e),
                finishedAt: new Date(),
            });
            throw e;
        }
    }
    async generateArticle(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'article_generate',
            status: 'running',
            stage: 'llm_call',
            inputJson: { keyword: dto.keyword, sections: dto.outline.sections?.length ?? 0, project_id: project.id },
            startedAt: new Date(),
        }));
        try {
            const start = Date.now();
            const res = await this.ai.generateArticle(dto.keyword, dto.outline, dto.context_chunks ?? []);
            const title = dto.outline.title || dto.keyword;
            const row = await this.articles.save(this.articles.create({
                project,
                title,
                contentHtml: res.data.html,
                outlineJson: dto.outline,
                status: 'draft',
                modelProvider: res.data.provider ?? null,
                modelName: res.data.model ?? null,
            }));
            const selfCheck = {
                score: null,
                issues: [],
                suggestions: [],
            };
            await this.tasks.update(task.id, { stage: 'seo_check' });
            try {
                const audit = await this.ai.auditPage({ html: res.data.html, keyword: dto.keyword });
                const data = (audit.data ?? {});
                selfCheck.score = data.score ?? 0;
                selfCheck.issues = data.issues ?? [];
                selfCheck.suggestions = data.suggestions ?? [];
            }
            catch {
                await this.tasks.update(task.id, { stage: 'seo_check_failed' });
            }
            await this.articles.update(row.id, { seoScore: selfCheck.score });
            const pendingReview = selfCheck.score != null && selfCheck.score < 80;
            await this.tasks.update(task.id, {
                status: pendingReview ? 'pending_review' : 'completed',
                stage: pendingReview ? 'seo_check' : 'done',
                outputJson: {
                    article_id: row.id,
                    title,
                    html_chars: res.data.html?.length ?? 0,
                    seo_score: selfCheck.score,
                    seo_issue_count: selfCheck.issues.length,
                },
                durationMs: Date.now() - start,
                modelProvider: res.data.provider ?? null,
                modelName: res.data.model ?? null,
                finishedAt: new Date(),
            });
            return {
                taskId: task.id,
                pendingReview,
                article: {
                    id: row.id,
                    title: row.title,
                    html: row.contentHtml,
                    model: res.data.model ?? null,
                    provider: res.data.provider ?? null,
                    latencyMs: res.duration_ms ?? Date.now() - start,
                },
                seo: {
                    score: selfCheck.score,
                    issues: selfCheck.issues,
                    suggestions: selfCheck.suggestions,
                },
            };
        }
        catch (e) {
            await this.tasks.update(task.id, {
                status: 'failed',
                stage: null,
                errorMessage: e instanceof Error ? e.message : String(e),
                finishedAt: new Date(),
            });
            throw e;
        }
    }
};
exports.ArticlesService = ArticlesService;
exports.ArticlesService = ArticlesService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Article)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        ai_client_service_1.AiClientService,
        projects_service_1.ProjectsService])
], ArticlesService);
//# sourceMappingURL=articles.service.js.map