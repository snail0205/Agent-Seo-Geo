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
var ArticlesService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ArticlesService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const ai_client_service_1 = require("../../common/ai-client.service");
const task_progress_service_1 = require("../../common/task-progress.service");
const ai_disclosure_1 = require("../../common/ai-disclosure");
const projects_service_1 = require("../projects/projects.service");
const REVIEW_FLOW = {
    outline_review: ['draft', 'rejected'],
    draft: ['in_review', 'outline_review'],
    rejected: ['in_review', 'outline_review'],
    in_review: ['approved', 'rejected', 'outline_review'],
    approved: ['published', 'in_review'],
    published: ['published'],
};
const ROLLBACK_TARGET = {
    draft: 'outline_review',
    rejected: 'outline_review',
    in_review: 'outline_review',
    approved: 'in_review',
};
let ArticlesService = ArticlesService_1 = class ArticlesService {
    constructor(articles, tasks, revisions, ai, projects, progress) {
        this.articles = articles;
        this.tasks = tasks;
        this.revisions = revisions;
        this.ai = ai;
        this.projects = projects;
        this.progress = progress;
    }
    async recordRevision(input) {
        try {
            await this.revisions.save(this.revisions.create({
                articleId: input.articleId,
                projectId: input.projectId ?? null,
                kind: input.kind,
                stageKey: input.stageKey ?? null,
                source: 'human',
                notes: input.notes ?? null,
            }));
        }
        catch (e) {
            console.warn(`人工改写埋点写入失败 article=${input.articleId}: ${e}`);
        }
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
        const htmlChanged = dto.content_html !== undefined && dto.content_html !== article.contentHtml;
        if (dto.content_html !== undefined)
            article.contentHtml = dto.content_html;
        if (dto.review_notes !== undefined)
            article.reviewNotes = dto.review_notes;
        await this.articles.save(article);
        if (htmlChanged) {
            await this.recordRevision({
                articleId: id,
                projectId: article.project?.id ?? null,
                kind: 'manual_html',
                notes: '人工提交整篇正文',
            });
            await this.adjustConfidenceFor(id, 'human_rewrite', {});
        }
        return this.findOne(id);
    }
    async adjustConfidenceFor(articleId, kind, opts) {
        const article = await this.findOne(articleId);
        const before = (0, ai_disclosure_1.trustFromStored)(article.confidence, article.confidenceReasons);
        const after = (0, ai_disclosure_1.applyHumanAdjustment)(before, { kind, ...opts });
        if (after.confidence === before.confidence && after.reasons.length === before.reasons.length) {
            return { confidence: after.confidence, changed: false, reasons: after.reasons };
        }
        await this.articles.update(articleId, {
            confidence: after.confidence,
            confidenceReasons: after.reasons,
            confidenceAdjustedAt: new Date(),
            confidenceAdjustedBy: opts.actor ?? null,
        });
        await this.recordRevision({
            articleId,
            projectId: article.project?.id ?? null,
            kind: 'confidence_adjust',
            notes: `${kind}:${before.confidence} → ${after.confidence}${opts.note ? ` · ${opts.note}` : ''}`,
        });
        return { confidence: after.confidence, changed: true, reasons: after.reasons, before: before.confidence };
    }
    async adjustConfidence(id, dto, actor) {
        const article = await this.findOne(id);
        const target = Number(dto.confidence);
        if (!Number.isFinite(target) || target < 0 || target > 100) {
            throw new common_1.BadRequestException('可信度分数必须是 0~100 的整数');
        }
        const note = (dto.note ?? '').trim();
        if (note.length < 4)
            throw new common_1.BadRequestException('人工修正可信度必须填写说明(至少 4 个字),用于回溯');
        const result = await this.adjustConfidenceFor(id, 'manual_override', {
            target: Math.round(target),
            note,
            actor: actor ?? null,
        });
        return {
            articleId: id,
            confidence: result.confidence,
            changed: result.changed,
            reasons: result.reasons,
            aiGenerated: article.aiGenerated,
        };
    }
    async settleReviewTasks(articleId, decision) {
        try {
            await this.tasks
                .createQueryBuilder()
                .update(entities_1.AiTask)
                .set({
                status: 'completed',
                stage: `review_${decision}`,
                finishedAt: new Date(),
                updatedAt: new Date(),
            })
                .where('status = :pending', { pending: 'pending_review' })
                .andWhere("output_json->>'article_id' = :articleId", { articleId: String(articleId) })
                .execute();
        }
        catch (e) {
            console.warn(`审核任务收尾失败 article=${articleId}: ${e}`);
        }
    }
    async approve(id, note) {
        const article = await this.findOne(id);
        if (article.status === 'outline_review') {
            this.assertTransition(article, '确认大纲', 'draft');
            await this.articles.update(id, {
                status: 'draft',
                reviewedAt: new Date(),
                reviewNotes: note?.trim() || article.reviewNotes,
            });
            await this.recordRevision({
                articleId: id,
                projectId: article.project?.id ?? null,
                kind: 'outline_approve',
                notes: note?.trim() || '大纲确认通过',
            });
            await this.settleReviewTasks(id, 'outline_approved');
            return this.findOne(id);
        }
        this.assertTransition(article, '审核通过', 'approved');
        await this.articles.update(id, {
            status: 'approved',
            reviewNotes: note?.trim() || article.reviewNotes,
            reviewedAt: new Date(),
        });
        await this.adjustConfidenceFor(id, 'human_reviewed', { actor: note?.trim() ? `审核人:${note.trim()}` : null });
        await this.settleReviewTasks(id, 'approved');
        return this.findOne(id);
    }
    async rollback(id, note) {
        const article = await this.findOne(id);
        const target = ROLLBACK_TARGET[article.status];
        if (!target) {
            throw new common_1.BadRequestException(`当前状态「${article.status}」没有可回退的上一节点`);
        }
        this.assertTransition(article, '回退', target);
        await this.articles.update(id, {
            status: target,
            reviewNotes: note?.trim() || article.reviewNotes,
        });
        await this.recordRevision({
            articleId: id,
            projectId: article.project?.id ?? null,
            kind: 'rollback',
            notes: `${article.status} → ${target}${note?.trim() ? ` · ${note.trim()}` : ''}`,
        });
        await this.settleReviewTasks(id, `rolled_back_to_${target}`);
        return this.findOne(id);
    }
    async assertBodyTarget(articleId, expectProjectId) {
        const article = await this.findOne(articleId);
        if (expectProjectId && article.project?.id !== expectProjectId) {
            throw new common_1.NotFoundException(`文章 #${articleId} 不存在`);
        }
        if (!ArticlesService_1.BODY_FILLABLE.has(article.status)) {
            throw new common_1.BadRequestException(`文章 #${articleId} 当前状态「${article.status}」不允许就地生成正文(仅 ${[...ArticlesService_1.BODY_FILLABLE].join(' / ')})`);
        }
        if (article.contentHtml?.trim()) {
            throw new common_1.BadRequestException(`文章 #${articleId} 已有正文,就地生成会覆盖它;如需改写请用「分段重写」`);
        }
        return article;
    }
    async writeBodyIntoArticle(articleId, existingTitle, body) {
        await this.articles.update(articleId, {
            title: body.title || existingTitle,
            contentHtml: body.html,
            outlineJson: body.outline,
            status: 'draft',
            modelProvider: body.modelProvider,
            modelName: body.modelName,
            aiGenerated: true,
        });
        return await this.findOne(articleId);
    }
    async regenerateOutlineForArticle(id, dto = {}) {
        const article = await this.findOne(id);
        if (!ArticlesService_1.OUTLINE_EDITABLE.has(article.status)) {
            throw new common_1.BadRequestException(`当前状态「${article.status}」不允许重做大纲(仅 ${[...ArticlesService_1.OUTLINE_EDITABLE].join(' / ')})`);
        }
        const keyword = article.keyword?.keyword ?? article.title ?? '';
        if (!keyword.trim())
            throw new common_1.BadRequestException('文章既无关联关键词也无标题,无法重做大纲');
        const result = await this.generateOutline({
            keyword,
            intent: dto.intent,
            project_id: article.project?.id,
            with_rag: dto.with_rag,
            task_id: dto.task_id,
            link_article_id: id,
        });
        await this.articles.update(id, {
            outlineJson: result.outline,
            title: result.outline.title || article.title,
        });
        await this.recordRevision({
            articleId: id,
            projectId: article.project?.id ?? null,
            kind: 'outline_regenerate',
            notes: `重做大纲(${result.outline.sections?.length ?? 0} 节,rag_chunks=${result.ragChunks})`,
        });
        return {
            articleId: id,
            taskId: result.taskId,
            outline: result.outline,
            model: result.model,
            provider: result.provider,
            ragChunks: result.ragChunks,
        };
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
    async reject(id, note) {
        const article = await this.findOne(id);
        this.assertTransition(article, '驳回', 'rejected');
        if (!note?.trim())
            throw new common_1.BadRequestException('驳回必须填写审核意见');
        const fromOutline = article.status === 'outline_review';
        await this.articles.update(id, {
            status: 'rejected',
            reviewNotes: note.trim(),
            reviewedAt: new Date(),
        });
        await this.recordRevision({
            articleId: id,
            projectId: article.project?.id ?? null,
            kind: fromOutline ? 'outline_reject' : 'status_reject',
            notes: note.trim(),
        });
        await this.settleReviewTasks(id, fromOutline ? 'outline_rejected' : 'rejected');
        return this.findOne(id);
    }
    async publish(id, url) {
        const article = await this.findOne(id);
        this.assertTransition(article, '发布', 'published');
        const base = (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
        const publishedUrl = url?.trim() || `${base}/blog/${id}`;
        const ownPublicPage = !url?.trim() || publishedUrl.startsWith(base);
        await this.articles.update(id, {
            status: 'published',
            publishedUrl,
            publishedAt: new Date(),
            ...(article.aiGenerated && ownPublicPage
                ? { aiDisclosure: article.aiDisclosure ?? ai_disclosure_1.DEFAULT_AI_DISCLOSURE, aiMarkedAt: new Date() }
                : {}),
        });
        return this.findOne(id);
    }
    async generateOutline(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'outline_generate',
                stage: dto.with_rag ? 'rag_search' : 'llm_call',
                inputJson: { keyword: dto.keyword, intent: dto.intent, with_rag: !!dto.with_rag, project_id: project.id },
            });
        try {
            const start = Date.now();
            let contextChunks = [];
            let ragChunks = 0;
            if (dto.with_rag) {
                await this.progress.stage(task.id, 'rag_search', 15, `检索素材库:${dto.keyword}`);
                try {
                    const rag = await this.ai.searchRag(project.id, dto.keyword, 6);
                    contextChunks = (rag.data?.results ?? []).map((r) => ({
                        source_url: r.source_url,
                        chunk: r.chunk,
                    }));
                    ragChunks = contextChunks.length;
                }
                catch {
                    await this.progress.stage(task.id, 'rag_search_failed', 20, '素材检索失败,按常识继续生成');
                }
            }
            await this.progress.stage(task.id, 'llm_call', 45, '模型生成大纲');
            const res = await this.ai.generateOutline(dto.keyword, dto.intent, contextChunks);
            const outline = res.data.outline;
            let outlineArticleId = null;
            if (dto.persist) {
                const row = await this.articles.save(this.articles.create({
                    project,
                    keyword: dto.keyword_id ? { id: dto.keyword_id } : null,
                    title: outline.title || dto.keyword,
                    outlineJson: outline,
                    status: 'outline_review',
                    aiGenerated: false,
                }));
                outlineArticleId = row.id;
            }
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    title: outline.title,
                    section_count: outline.sections?.length ?? 0,
                    rag_chunks: ragChunks,
                    ...(outlineArticleId ? { article_id: outlineArticleId } : {}),
                    ...(dto.link_article_id ? { article_id: dto.link_article_id, regenerated: true } : {}),
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: res.data.provider ?? null,
                modelName: res.data.model ?? null,
            }, '大纲已生成');
            return {
                taskId: task.id,
                projectId: project.id,
                outline,
                ragChunks,
                model: res.data.model ?? null,
                provider: res.data.provider ?? null,
                latencyMs: res.duration_ms ?? Date.now() - start,
                articleId: outlineArticleId ?? dto.link_article_id ?? null,
                status: outlineArticleId ? 'outline_review' : null,
            };
        }
        catch (e) {
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async searchRagChunks(project, query) {
        try {
            const rag = await this.ai.searchRag(project.id, query, 6);
            const chunks = (rag.data?.results ?? [])
                .map((r) => ({ source_url: r.source_url ?? '', chunk: r.chunk ?? '' }))
                .filter((c) => c.chunk.length > 0);
            return { chunks, count: chunks.length };
        }
        catch {
            return { chunks: [], count: 0 };
        }
    }
    async generateArticle(dto) {
        const target = dto.article_id ? await this.assertBodyTarget(dto.article_id, dto.project_id) : null;
        const project = target?.project ??
            (dto.project_id
                ? await this.projects.findById(dto.project_id)
                : await this.projects.findOrCreateDefault());
        const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'article_generate',
                stage: dto.with_rag ? 'rag_search' : 'llm_call',
                inputJson: { keyword: dto.keyword, sections: dto.outline.sections?.length ?? 0, with_rag: !!dto.with_rag, project_id: project.id },
            });
        try {
            const start = Date.now();
            let contextChunks = (dto.context_chunks ?? []).slice();
            let ragChunks = contextChunks.length;
            if (dto.with_rag && contextChunks.length === 0) {
                await this.progress.stage(task.id, 'rag_search', 10, `检索素材库:${dto.keyword}`);
                const r = await this.searchRagChunks(project, dto.keyword);
                contextChunks = r.chunks;
                ragChunks = r.count;
            }
            await this.progress.stage(task.id, 'llm_call', 30, dto.staged ? '分段生成正文' : '模型生成正文');
            const res = await this.ai.generateArticle(dto.keyword, dto.outline, contextChunks, undefined, undefined, dto.staged);
            const title = dto.outline.title || dto.keyword;
            const row = target
                ? await this.writeBodyIntoArticle(target.id, target.title, {
                    title,
                    html: res.data.html,
                    outline: dto.outline,
                    modelProvider: res.data.provider ?? null,
                    modelName: res.data.model ?? null,
                })
                : await this.articles.save(this.articles.create({
                    project,
                    title,
                    contentHtml: res.data.html,
                    outlineJson: dto.outline,
                    status: 'draft',
                    modelProvider: res.data.provider ?? null,
                    modelName: res.data.model ?? null,
                    aiGenerated: true,
                }));
            const selfCheck = {
                score: null,
                issues: [],
                suggestions: [],
            };
            await this.progress.stage(task.id, 'seo_check', 85, '生成后 SEO 自检');
            try {
                const audit = await this.ai.auditPage({ html: res.data.html, keyword: dto.keyword });
                const data = (audit.data ?? {});
                selfCheck.score = data.score ?? 0;
                selfCheck.issues = data.issues ?? [];
                selfCheck.suggestions = data.suggestions ?? [];
            }
            catch {
                await this.progress.stage(task.id, 'seo_check_failed', 85, 'SEO 自检失败,保留已生成正文');
            }
            const pendingReview = selfCheck.score != null && selfCheck.score < 80;
            await this.articles.update(row.id, {
                seoScore: selfCheck.score,
                ...(pendingReview ? { status: 'in_review' } : {}),
            });
            const fragments = Array.isArray(res.data.fragments) ? res.data.fragments : null;
            const degraded = Array.isArray(res.data.degraded) ? res.data.degraded : [];
            const trust = (0, ai_disclosure_1.scoreTrust)({
                ragRequested: !!dto.with_rag,
                ragChunks: dto.with_rag ? ragChunks : null,
                stageCount: fragments?.length ?? 0,
                degradedStages: degraded,
                fallbackCount: res.data?.fallback_count ?? 0,
            });
            await this.articles.update(row.id, {
                confidence: trust.confidence,
                confidenceReasons: trust.reasons,
            });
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
                    rag_chunks: ragChunks,
                    confidence: trust.confidence,
                    low_confidence: trust.lowConfidence,
                    trust_reasons: trust.reasons.map((r) => r.code),
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: res.data.provider ?? null,
                modelName: res.data.model ?? null,
                finishedAt: new Date(),
            });
            await this.progress.finish(task.id, {
                status: pendingReview ? 'pending_review' : 'completed',
                stage: pendingReview ? 'seo_check' : 'done',
            }, pendingReview ? '正文已生成,SEO 自检低于阈值,待人工审核' : '正文已生成');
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
                trust,
                fragments,
                degraded,
            };
        }
        catch (e) {
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async regenerateStage(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'article_stage_regen',
                stage: dto.with_rag ? 'rag_search' : 'llm_call',
                inputJson: { keyword: dto.keyword, stage_key: dto.stage_key, with_rag: !!dto.with_rag, project_id: project.id },
            });
        try {
            const start = Date.now();
            let contextChunks = (dto.context_chunks ?? []).slice();
            let ragChunks = contextChunks.length;
            if (dto.with_rag && contextChunks.length === 0) {
                const r = await this.searchRagChunks(project, dto.keyword);
                contextChunks = r.chunks;
                ragChunks = r.count;
                await this.progress.stage(task.id, 'llm_call', 50, '重新生成该章节');
            }
            const res = await this.ai.regenerateStage({
                keyword: dto.keyword,
                outline: dto.outline,
                stageKey: dto.stage_key,
                contextChunks,
                provider: dto.provider,
                model: dto.model,
            });
            const data = (res.data ?? {});
            const ok = data.status === 'ok';
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    stage_key: dto.stage_key,
                    ok,
                    retries: data.retries ?? 0,
                    html_chars: data.html?.length ?? 0,
                    rag_chunks: ragChunks,
                    html: data.html ?? '',
                    error: ok ? null : (data.error ?? '重新生成失败'),
                    article_id: dto.article_id ?? null,
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: data.html ? res.data.provider ?? null : null,
                modelName: data.html ? res.data.model ?? null : null,
                finishedAt: new Date(),
            });
            if (ok && dto.article_id) {
                await this.recordRevision({
                    articleId: dto.article_id,
                    projectId: project.id,
                    kind: 'stage_regen',
                    stageKey: dto.stage_key,
                    notes: `人工重写章节 ${dto.stage_key}`,
                });
            }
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
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async compare(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'article_compare',
                stage: 'compare',
                inputJson: {
                    keyword: dto.keyword,
                    sections: dto.outline.sections?.length ?? 0,
                    with_rag: !!dto.with_rag,
                    models: dto.models,
                    project_id: project.id,
                },
            });
        try {
            const start = Date.now();
            await this.progress.stage(task.id, 'compare', 10, `对比 ${dto.models.length} 个模型`);
            const contextChunks = dto.with_rag && (!dto.context_chunks || dto.context_chunks.length === 0)
                ? (await this.searchRagChunks(project, dto.keyword)).chunks
                : (dto.context_chunks ?? []);
            const results = [];
            for (const [index, m] of dto.models.entries()) {
                try {
                    await this.progress.stage(task.id, 'compare', Math.round(10 + (70 * index) / Math.max(1, dto.models.length)), `模型 ${index + 1}/${dto.models.length}:${m.provider}/${m.model}`);
                    const gen = await this.ai.generateArticle(dto.keyword, dto.outline, contextChunks, m.provider, m.model);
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
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    project_id: project.id,
                    best_index: bestIndex,
                    rag_chunks: contextChunks.length,
                    results: results.map((r) => ({
                        provider: r.provider,
                        model: r.model,
                        error: r.error ?? null,
                        seo_score: r.seo.score,
                        geo_score: r.seo.geo.score,
                        latency_ms: r.latencyMs,
                        html_chars: r.html.length,
                        html: r.html,
                        seo: r.seo,
                    })),
                },
                durationMs: Date.now() - start,
            }, `已完成 ${results.filter((r) => !r.error).length}/${results.length} 个模型对比`);
            return { taskId: task.id, projectId: project.id, results, bestIndex };
        }
        catch (e) {
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async pick(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const title = dto.outline.title || dto.keyword;
        const trust = (0, ai_disclosure_1.scoreTrust)({
            ragRequested: !!dto.with_rag,
            ragChunks: null,
            fallbackCount: 0,
        });
        const row = await this.articles.save(this.articles.create({
            project,
            title,
            contentHtml: dto.html,
            outlineJson: dto.outline,
            status: (dto.seo?.score != null && dto.seo.score < 80) ? 'in_review' : 'draft',
            modelProvider: dto.provider,
            modelName: dto.model,
            seoScore: dto.seo?.score ?? null,
            aiGenerated: true,
            confidence: trust.confidence,
            confidenceReasons: trust.reasons,
        }));
        const pendingReview = dto.seo?.score != null && dto.seo.score < 80;
        const finalTask = {
            status: pendingReview ? 'pending_review' : 'completed',
            stage: pendingReview ? 'seo_check' : 'done',
            outputJson: {
                article_id: row.id,
                title,
                html_chars: dto.html?.length ?? 0,
                seo_score: dto.seo?.score ?? null,
                seo_issue_count: dto.seo?.issues?.length ?? 0,
                confidence: trust.confidence,
                low_confidence: trust.lowConfidence,
                trust_reasons: trust.reasons.map((r) => r.code),
            },
            modelProvider: dto.provider,
            modelName: dto.model,
            finishedAt: new Date(),
        };
        let task;
        if (dto.task_id) {
            await this.progress.finish(dto.task_id, finalTask, '已采纳所选版本');
            task = { id: dto.task_id };
        }
        else {
            const created = await this.progress.createRunning({
                taskType: 'article_pick',
                stage: 'pick',
                inputJson: { keyword: dto.keyword, sections: dto.outline.sections?.length ?? 0, project_id: project.id },
            });
            await this.progress.finish(created.id, finalTask, '已采纳所选版本');
            task = created;
        }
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
            trust,
        };
    }
    async geoEnhance(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'geo_enhance',
                stage: 'llm_call',
                inputJson: { url: dto.url ?? null, keyword: dto.keyword ?? null, html_chars: dto.html?.length ?? 0, provider: dto.provider ?? null, model: dto.model ?? null, project_id: project.id },
            });
        try {
            const start = Date.now();
            await this.progress.stage(task.id, 'llm_call', 25, '模型改写为 GEO 友好结构');
            const res = await this.ai.enhanceGeo(dto);
            const data = (res.data ?? {});
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    geo_before_score: data.geo_before?.score ?? null,
                    geo_after_score: data.geo_after?.score ?? null,
                    changes: data.changes ?? [],
                    html_chars: (data.html ?? '').length,
                    html: data.html ?? '',
                    geo_before: data.geo_before ?? null,
                    geo_after: data.geo_after ?? null,
                    audit_before: data.audit_before ?? null,
                    audit_after: data.audit_after ?? null,
                    provider: res.data?.provider ?? null,
                    model: res.data?.model ?? null,
                    project_id: project.id,
                    latency_ms: res.duration_ms ?? Date.now() - start,
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: res.data?.provider ?? null,
                modelName: res.data?.model ?? null,
            }, `GEO 分 ${data.geo_before?.score ?? '—'} → ${data.geo_after?.score ?? '—'}`);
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
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async ragIndex(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'rag_index',
                stage: 'crawl',
                inputJson: { project_id: project.id, urls: dto.urls },
            });
        try {
            const start = Date.now();
            await this.progress.stage(task.id, 'crawl', 10, `抓取并切分 ${dto.urls.length} 个页面`);
            const res = await this.ai.indexRag(project.id, dto.urls);
            const data = (res.data ?? {});
            await this.progress.finish(task.id, {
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
            }, `入库 ${data.chunks ?? 0} 个分块(成功 ${data.indexed_urls ?? 0} 个页面)`);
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
            await this.progress.fail(task.id, e);
            throw e;
        }
    }
    async ragIndexText(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'rag_index',
                stage: 'embed',
                inputJson: { project_id: project.id, source_name: dto.source_name, text_len: dto.text.length },
            });
        try {
            const start = Date.now();
            await this.progress.stage(task.id, 'embed', 10, `向量化素材「${dto.source_name}」`);
            const res = await this.ai.indexRagText(project.id, dto.source_name, dto.text);
            const data = (res.data ?? {});
            await this.progress.finish(task.id, {
                status: 'completed',
                stage: 'done',
                outputJson: {
                    source_name: data.source_name ?? dto.source_name,
                    chunks: data.chunks ?? 0,
                    failed: data.failed ?? [],
                },
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: data.provider ?? null,
                modelName: data.model ?? null,
            }, `素材「${data.source_name ?? dto.source_name}」已入库 ${data.chunks ?? 0} 个分块`);
            return {
                taskId: task.id,
                projectId: project.id,
                sourceName: data.source_name ?? dto.source_name,
                chunks: data.chunks ?? 0,
                failed: data.failed ?? [],
                model: data.model ?? null,
                provider: data.provider ?? null,
            };
        }
        catch (e) {
            await this.progress.fail(task.id, e);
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
    async ragDeleteSource(dto) {
        const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault();
        const res = await this.ai.deleteRagSource(project.id, dto.source_url);
        const data = (res.data ?? {});
        return {
            projectId: project.id,
            sourceUrl: dto.source_url,
            deleted: data.deleted ?? 0,
        };
    }
    async ragClear(projectId) {
        const project = projectId
            ? await this.projects.findById(projectId)
            : await this.projects.findOrCreateDefault();
        const res = await this.ai.clearRagSources(project.id);
        const data = (res.data ?? {});
        return {
            projectId: project.id,
            deleted: data.deleted ?? 0,
        };
    }
};
exports.ArticlesService = ArticlesService;
ArticlesService.OUTLINE_EDITABLE = new Set(['outline_review', 'draft', 'rejected']);
ArticlesService.BODY_FILLABLE = new Set(['draft']);
exports.ArticlesService = ArticlesService = ArticlesService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.Article)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __param(2, (0, typeorm_1.InjectRepository)(entities_1.ArticleRevision)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        ai_client_service_1.AiClientService,
        projects_service_1.ProjectsService,
        task_progress_service_1.TaskProgressService])
], ArticlesService);
//# sourceMappingURL=articles.service.js.map