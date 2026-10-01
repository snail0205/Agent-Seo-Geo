import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.service';
import { TasksService } from '../tasks/tasks.service';
import { ArticlesService } from './articles.service';
type AuthedRequest = Request & {
    user?: AuthUser;
};
export declare class OutlineDto {
    keyword: string;
    intent?: string;
    project_id?: number;
    with_rag?: boolean;
    async?: boolean;
    persist?: boolean;
    keyword_id?: number;
}
export declare class GenerateArticleDto {
    keyword: string;
    outline: Record<string, unknown>;
    context_chunks?: Array<{
        source_url: string;
        chunk: string;
    }>;
    project_id?: number;
    keyword_id?: number;
    article_id?: number;
    staged?: boolean;
    with_rag?: boolean;
    async?: boolean;
}
export declare class RegenerateStageDto {
    keyword: string;
    outline: Record<string, unknown>;
    stage_key: string;
    context_chunks?: Array<{
        source_url: string;
        chunk: string;
    }>;
    provider?: string;
    model?: string;
    with_rag?: boolean;
    project_id?: number;
    article_id?: number;
    async?: boolean;
}
export declare class CompareModelDto {
    provider: string;
    model: string;
}
export declare class CompareArticleDto {
    keyword: string;
    outline: Record<string, unknown>;
    context_chunks?: Array<{
        source_url: string;
        chunk: string;
    }>;
    with_rag?: boolean;
    project_id?: number;
    models: CompareModelDto[];
    async?: boolean;
}
export declare class PickArticleDto {
    keyword: string;
    outline: Record<string, unknown>;
    project_id?: number;
    provider: string;
    model: string;
    html: string;
    with_rag?: boolean;
    seo?: {
        score?: number | null;
        geo?: {
            score?: number;
            checks?: any[];
        };
        issues?: any[];
        suggestions?: string[];
    };
    async?: boolean;
}
export declare class GeoEnhanceDto {
    html: string;
    url?: string;
    keyword?: string;
    provider?: string;
    model?: string;
    project_id?: number;
    async?: boolean;
}
export declare class RagIndexDto {
    urls: string[];
    project_id?: number;
    async?: boolean;
}
export declare class RagIndexTextDto {
    source_name: string;
    text: string;
    project_id?: number;
    async?: boolean;
}
export declare class RagSourceDeleteDto {
    source_url: string;
    project_id?: number;
}
export declare class RagClearDto {
    project_id?: number;
}
export declare class UpdateArticleDto {
    title?: string;
    content_html?: string;
    review_notes?: string;
}
export declare class ReviewActionDto {
    note?: string;
}
export declare class ArticleReviewDto {
    action: 'approve' | 'reject' | 'rollback';
    note?: string;
}
export declare class RegenerateOutlineDto {
    intent?: string;
    with_rag?: boolean;
    async?: boolean;
}
export declare class AdjustConfidenceDto {
    confidence: number;
    note: string;
}
export declare class PublishDto {
    url?: string;
}
export declare class ArticlesController {
    private readonly articles;
    private readonly tasks;
    constructor(articles: ArticlesService, tasks: TasksService);
    private enqueue;
    list(projectId?: string): Promise<import("../../entities").Article[]>;
    findOne(id: number): Promise<import("../../entities").Article>;
    outline(dto: OutlineDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
        taskId: number;
        projectId: number;
        outline: import("./articles.service").OutlineDraft;
        ragChunks: number;
        model: any;
        provider: any;
        latencyMs: number;
        articleId: number | null;
        status: string | null;
    }>;
    create(dto: GenerateArticleDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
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
            issues: import("../audits/audits.service").AuditIssue[];
            suggestions: string[];
        };
        trust: import("../../common/ai-disclosure").TrustResult;
        fragments: any;
        degraded: any;
    }>;
    compare(dto: CompareArticleDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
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
                issues: import("../audits/audits.service").AuditIssue[];
                suggestions: string[];
            };
        }[];
        bestIndex: number;
    }>;
    pick(dto: PickArticleDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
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
    regenerateStage(dto: RegenerateStageDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
        taskId: number;
        html: string;
        status: string;
        retries: number;
        error: string | null;
        model: any;
        provider: any;
        latencyMs: number;
    }>;
    geoEnhance(dto: GeoEnhanceDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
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
    ragIndex(dto: RagIndexDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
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
    ragIndexText(dto: RagIndexTextDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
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
    ragDeleteSource(dto: RagSourceDeleteDto): Promise<{
        projectId: number;
        sourceUrl: string;
        deleted: number;
    }>;
    ragClear(dto: RagClearDto): Promise<{
        projectId: number;
        deleted: number;
    }>;
    ragList(projectId?: string): Promise<{
        projectId: number;
        totalChunks: number;
        sources: {
            source_url: string;
            chunk_count: number;
            first_indexed_at?: string | null;
            last_indexed_at?: string | null;
        }[];
    }>;
    update(id: number, dto: UpdateArticleDto): Promise<import("../../entities").Article>;
    remove(id: number): Promise<{
        id: number;
    }>;
    submit(id: number): Promise<import("../../entities").Article>;
    approve(id: number, dto: ReviewActionDto): Promise<import("../../entities").Article>;
    reject(id: number, dto: ReviewActionDto): Promise<import("../../entities").Article>;
    review(id: number, dto: ArticleReviewDto): Promise<import("../../entities").Article>;
    rollback(id: number, dto: ReviewActionDto): Promise<import("../../entities").Article>;
    regenerateOutline(id: number, dto: RegenerateOutlineDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    } | {
        articleId: number;
        taskId: number;
        outline: import("./articles.service").OutlineDraft;
        model: any;
        provider: any;
        ragChunks: number;
    }>;
    adjustConfidence(id: number, dto: AdjustConfidenceDto, req: AuthedRequest): Promise<{
        articleId: number;
        confidence: number;
        changed: boolean;
        reasons: import("../../common/ai-disclosure").TrustReason[];
        aiGenerated: boolean;
    }>;
    publish(id: number, dto: PublishDto): Promise<import("../../entities").Article>;
}
export {};
