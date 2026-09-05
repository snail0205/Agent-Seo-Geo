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
        const base = (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
        const publishedUrl = url?.trim() || `${base}/blog/${id}`;
        await this.articles.update(id, {
            status: 'published',
            publishedUrl,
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
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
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
            const res = await this.ai.generateArticle(dto.keyword, dto.outline, dto.context_chunks ?? [], undefined, undefined, dto.staged);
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
            const fragments = Array.isArray(res.data.fragments) ? res.data.fragments : null;
            const degraded = Array.isArray(res.data.degraded) ? res.data.degraded : [];
            await this.tasks.update(task.id, {
                status: pendingReview ? 'pending_review' : 'completed',
                stage: pendingReview ? 'seo_check' : 'done',
                outputJson: {
                    article_id: row.id,
                    title,
                    html_chars: res.data.html?.length ?? 0,
                    seo_score: selfCheck.score,
                    seo_issue_count: selfCheck.issues.length,
                    staged: !!dto.staged,
                    stage_count: fragments?.length ?? 0,
                    degraded_stages: degraded,
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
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
                fragments,
                degraded,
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
    async regenerateStage(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'article_stage_regen',
            status: 'running',
            stage: 'llm_call',
            inputJson: { keyword: dto.keyword, stage_key: dto.stage_key, project_id: project.id },
            startedAt: new Date(),
        }));
        try {
            const start = Date.now();
            const res = await this.ai.regenerateStage({
                keyword: dto.keyword,
                outline: dto.outline,
                stageKey: dto.stage_key,
                contextChunks: dto.context_chunks ?? [],
                provider: dto.provider,
                model: dto.model,
            });
            const data = (res.data ?? {});
            const ok = data.status === 'ok';
            await this.tasks.update(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    stage_key: dto.stage_key,
                    ok,
                    retries: data.retries ?? 0,
                    html_chars: data.html?.length ?? 0,
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: data.html ? res.data.provider ?? null : null,
                modelName: data.html ? res.data.model ?? null : null,
                finishedAt: new Date(),
            });
            return {
                taskId: task.id,
                html: data.html ?? '',
                status: data.status ?? 'degraded',
                retries: data.retries ?? 0,
                error: ok ? null : (data.error ?? '重新生成失败'),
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
    async compare(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'article_compare',
            status: 'running',
            stage: 'compare',
            inputJson: {
                keyword: dto.keyword,
                sections: dto.outline.sections?.length ?? 0,
                models: dto.models,
                project_id: project.id,
            },
            startedAt: new Date(),
        }));
        try {
            const start = Date.now();
            const results = [];
            for (const m of dto.models) {
                try {
                    const gen = await this.ai.generateArticle(dto.keyword, dto.outline, dto.context_chunks ?? [], m.provider, m.model);
                    const html = (gen.data?.html ?? '');
                    const audit = await this.ai.auditPage({ html, keyword: dto.keyword });
                    const data = (audit.data ?? {});
                    results.push({
                        provider: m.provider,
                        model: m.model,
                        html,
                        latencyMs: gen.duration_ms ?? 0,
                        seo: {
                            score: data.score ?? 0,
                            geo: { score: data.geo?.score ?? 0, checks: data.geo?.checks ?? [] },
                            issues: data.issues ?? [],
                            suggestions: data.suggestions ?? [],
                        },
                    });
                }
                catch (e) {
                    results.push({
                        provider: m.provider,
                        model: m.model,
                        html: '',
                        latencyMs: 0,
                        error: e instanceof Error ? e.message : String(e),
                        seo: { score: 0, geo: { score: 0, checks: [] }, issues: [], suggestions: [] },
                    });
                }
            }
            let bestIndex = -1;
            results.forEach((r, i) => {
                if (r.error)
                    return;
                if (bestIndex < 0) {
                    bestIndex = i;
                    return;
                }
                const best = results[bestIndex];
                const better = r.seo.score > best.seo.score ||
                    (r.seo.score === best.seo.score && r.seo.geo.score > best.seo.geo.score) ||
                    (r.seo.score === best.seo.score && r.seo.geo.score === best.seo.geo.score && r.latencyMs < best.latencyMs);
                if (better)
                    bestIndex = i;
            });
            await this.tasks.update(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    results: results.map((r) => ({
                        provider: r.provider,
                        model: r.model,
                        error: r.error ?? null,
                        seo_score: r.seo.score,
                        geo_score: r.seo.geo.score,
                        latency_ms: r.latencyMs,
                    })),
                    best_index: bestIndex,
                },
                durationMs: Date.now() - start,
                finishedAt: new Date(),
            });
            return { taskId: task.id, projectId: project.id, results, bestIndex };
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
    async pick(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const title = dto.outline.title || dto.keyword;
        const row = await this.articles.save(this.articles.create({
            project,
            title,
            contentHtml: dto.html,
            outlineJson: dto.outline,
            status: 'draft',
            modelProvider: dto.provider,
            modelName: dto.model,
            seoScore: dto.seo?.score ?? null,
        }));
        const pendingReview = dto.seo?.score != null && dto.seo.score < 80;
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'article_pick',
            status: pendingReview ? 'pending_review' : 'completed',
            stage: pendingReview ? 'seo_check' : 'done',
            inputJson: { keyword: dto.keyword, sections: dto.outline.sections?.length ?? 0, project_id: project.id },
            outputJson: {
                article_id: row.id,
                title,
                html_chars: dto.html?.length ?? 0,
                seo_score: dto.seo?.score ?? null,
                seo_issue_count: dto.seo?.issues?.length ?? 0,
            },
            modelProvider: dto.provider,
            modelName: dto.model,
            startedAt: new Date(),
            finishedAt: new Date(),
        }));
        return {
            taskId: task.id,
            pendingReview,
            article: {
                id: row.id,
                title: row.title,
                html: row.contentHtml,
                model: dto.model,
                provider: dto.provider,
                latencyMs: 0,
            },
            seo: {
                score: dto.seo?.score ?? null,
                geo: dto.seo?.geo ?? null,
                issues: dto.seo?.issues ?? [],
                suggestions: dto.seo?.suggestions ?? [],
            },
        };
    }
    async geoEnhance(dto) {
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'geo_enhance',
            status: 'running',
            stage: 'llm_call',
            inputJson: { url: dto.url ?? null, keyword: dto.keyword ?? null, html_chars: dto.html?.length ?? 0, provider: dto.provider ?? null, model: dto.model ?? null },
            startedAt: new Date(),
        }));
        try {
            const start = Date.now();
            const res = await this.ai.enhanceGeo(dto);
            const data = (res.data ?? {});
            await this.tasks.update(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    geo_before_score: data.geo_before?.score ?? null,
                    geo_after_score: data.geo_after?.score ?? null,
                    changes: data.changes ?? [],
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: res.data?.provider ?? null,
                modelName: res.data?.model ?? null,
                finishedAt: new Date(),
            });
            return {
                taskId: task.id,
                html: data.html ?? '',
                changes: data.changes ?? [],
                geoBefore: data.geo_before ?? null,
                geoAfter: data.geo_after ?? null,
                auditBefore: data.audit_before ?? null,
                auditAfter: data.audit_after ?? null,
                model: res.data?.model ?? null,
                provider: res.data?.provider ?? null,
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
    async ragIndex(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = await this.tasks.save(this.tasks.create({
            taskType: 'rag_index',
            status: 'running',
            stage: 'crawl',
            inputJson: { project_id: project.id, urls: dto.urls },
            startedAt: new Date(),
        }));
        try {
            const start = Date.now();
            const res = await this.ai.indexRag(project.id, dto.urls);
            const data = (res.data ?? {});
            await this.tasks.update(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    urls: data.urls ?? 0,
                    indexed_urls: data.indexed_urls ?? 0,
                    chunks: data.chunks ?? 0,
                    failed: data.failed ?? [],
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: data.provider ?? null,
                modelName: data.model ?? null,
                finishedAt: new Date(),
            });
            return {
                taskId: task.id,
                projectId: project.id,
                urls: data.urls ?? 0,
                indexedUrls: data.indexed_urls ?? 0,
                chunks: data.chunks ?? 0,
                failed: data.failed ?? [],
                model: data.model ?? null,
                provider: data.provider ?? null,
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
    async ragList(projectId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const res = await this.ai.listRag(project.id);
        const data = (res.data ?? {});
        return {
            projectId: project.id,
            totalChunks: data.total_chunks ?? 0,
            sources: data.sources ?? [],
        };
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