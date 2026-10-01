import { Repository } from 'typeorm';
import { AiTask, Article, ArticleRevision } from '../../entities';
import { AiClientService } from '../../common/ai-client.service';
import { TaskProgressService } from '../../common/task-progress.service';
import { ProjectsService } from '../projects/projects.service';
import type { AuditIssue } from '../audits/audits.service';
export interface OutlineDraft {
    title?: string;
    meta_description?: string;
    sections?: Array<{
        type: string;
        text: string;
        suggestions?: string;
    }>;
    [key: string]: unknown;
}
interface RagChunk {
    source_url: string;
    chunk: string;
}
export declare class ArticlesService {
    private readonly articles;
    private readonly tasks;
    private readonly revisions;
    private readonly ai;
    private readonly projects;
    private readonly progress;
    constructor(articles: Repository<Article>, tasks: Repository<AiTask>, revisions: Repository<ArticleRevision>, ai: AiClientService, projects: ProjectsService, progress: TaskProgressService);
    private recordRevision;
    list(projectId?: number): Promise<Article[]>;
    findOne(id: number): Promise<Article>;
    update(id: number, dto: {
        title?: string;
        content_html?: string;
        review_notes?: string;
    }): Promise<Article>;
    private adjustConfidenceFor;
    adjustConfidence(id: number, dto: {
        confidence: number;
        note: string;
    }, actor?: string | null): Promise<{
        articleId: number;
        confidence: number;
        changed: boolean;
        reasons: import("../../common/ai-disclosure").TrustReason[];
        aiGenerated: boolean;
    }>;
    private settleReviewTasks;
    approve(id: number, note?: string): Promise<Article>;
    rollback(id: number, note?: string): Promise<Article>;
    private static readonly OUTLINE_EDITABLE;
    private static readonly BODY_FILLABLE;
    private assertBodyTarget;
    private writeBodyIntoArticle;
    regenerateOutlineForArticle(id: number, dto?: {
        intent?: string;
        with_rag?: boolean;
        task_id?: number;
    }): Promise<{
        articleId: number;
        taskId: number;
        outline: OutlineDraft;
        model: any;
        provider: any;
        ragChunks: number;
    }>;
    remove(id: number): Promise<{
        id: number;
    }>;
    private assertTransition;
    submitReview(id: number): Promise<Article>;
    reject(id: number, note: string): Promise<Article>;
    publish(id: number, url?: string): Promise<Article>;
    generateOutline(dto: {
        keyword: string;
        intent?: string;
        project_id?: number;
        with_rag?: boolean;
        persist?: boolean;
        keyword_id?: number;
        link_article_id?: number;
        task_id?: number;
    }): Promise<{
        taskId: number;
        projectId: number;
        outline: OutlineDraft;
        ragChunks: number;
        model: any;
        provider: any;
        latencyMs: number;
        articleId: number | null;
        status: string | null;
    }>;
    private searchRagChunks;
    generateArticle(dto: {
        keyword: string;
        outline: OutlineDraft;
        context_chunks?: RagChunk[];
        with_rag?: boolean;
        project_id?: number;
        keyword_id?: number;
        staged?: boolean;
        article_id?: number;
        task_id?: number;
    }): Promise<{
        taskId: number;
        pendingReview: boolean;
        article: {
            id: number;
            title: string | null;
            html: string | null;
            model: any;
            provider: any;
            latencyMs: number;
        };
        seo: {
            score: number | null;
            issues: AuditIssue[];
            suggestions: string[];
        };
        trust: import("../../common/ai-disclosure").TrustResult;
        fragments: any;
        degraded: any;
    }>;
    regenerateStage(dto: {
        keyword: string;
        outline: OutlineDraft;
        stage_key: string;
        context_chunks?: RagChunk[];
        with_rag?: boolean;
        provider?: string;
        model?: string;
        project_id?: number;
        article_id?: number;
        task_id?: number;
    }): Promise<{
        taskId: number;
        html: string;
        status: string;
        retries: number;
        error: string | null;
        model: any;
        provider: any;
        latencyMs: number;
    }>;
    compare(dto: {
        keyword: string;
        outline: OutlineDraft;
        context_chunks?: RagChunk[];
        with_rag?: boolean;
        project_id?: number;
        models: Array<{
            provider: string;
            model: string;
        }>;
        task_id?: number;
    }): Promise<{
        taskId: number;
        projectId: number;
        results: {
            provider: string;
            model: string;
            html: string;
            latencyMs: number;
            error?: string;
            seo: {
                score: number;
                geo: {
                    score: number;
                    checks: unknown[];
                };
                issues: AuditIssue[];
                suggestions: string[];
            };
        }[];
        bestIndex: number;
    }>;
    pick(dto: {
        project_id?: number;
        keyword: string;
        outline: OutlineDraft;
        provider: string;
        model: string;
        html: string;
        with_rag?: boolean;
        seo?: {
            score?: number | null;
            geo?: {
                score?: number;
                checks?: unknown[];
            };
            issues?: any[];
            suggestions?: string[];
        };
        task_id?: number;
    }): Promise<{
        taskId: number;
        pendingReview: boolean;
        article: {
            id: number;
            title: string | null;
            html: string | null;
            model: string;
            provider: string;
            latencyMs: number;
        };
        seo: {
            score: number | null;
            geo: {
                score?: number;
                checks?: unknown[];
            } | null;
            issues: any[];
            suggestions: string[];
        };
        trust: import("../../common/ai-disclosure").TrustResult;
    }>;
    geoEnhance(dto: {
        html: string;
        url?: string;
        keyword?: string;
        provider?: string;
        model?: string;
        project_id?: number;
        task_id?: number;
    }): Promise<{
        taskId: number;
        html: string;
        changes: {
            type: string;
            action: string;
            detail: string;
        }[];
        geoBefore: {
            score?: number;
            checks?: unknown[];
        } | null;
        geoAfter: {
            score?: number;
            checks?: unknown[];
        } | null;
        auditBefore: any;
        auditAfter: any;
        model: any;
        provider: any;
        latencyMs: number;
    }>;
    ragIndex(dto: {
        urls: string[];
        project_id?: number;
        task_id?: number;
    }): Promise<{
        taskId: number;
        projectId: number;
        urls: number;
        indexedUrls: number;
        chunks: number;
        failed: {
            url: string;
            error: string;
        }[];
        model: string | null;
        provider: string | null;
    }>;
    ragIndexText(dto: {
        source_name: string;
        text: string;
        project_id?: number;
        task_id?: number;
    }): Promise<{
        taskId: number;
        projectId: number;
        sourceName: string;
        chunks: number;
        failed: {
            source_name: string;
            error: string;
        }[];
        model: string | null;
        provider: string | null;
    }>;
    ragList(projectId?: number): Promise<{
        projectId: number;
        totalChunks: number;
        sources: {
            source_url: string;
            chunk_count: number;
            first_indexed_at?: string | null;
            last_indexed_at?: string | null;
        }[];
    }>;
    ragDeleteSource(dto: {
        source_url: string;
        project_id?: number;
    }): Promise<{
        projectId: number;
        sourceUrl: string;
        deleted: number;
    }>;
    ragClear(projectId?: number): Promise<{
        projectId: number;
        deleted: number;
    }>;
}
export {};
