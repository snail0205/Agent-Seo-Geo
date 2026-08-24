import { ArticlesService } from './articles.service';
export declare class OutlineDto {
    keyword: string;
    intent?: string;
    project_id?: number;
    with_rag?: boolean;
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
}
export declare class UpdateArticleDto {
    title?: string;
    content_html?: string;
    review_notes?: string;
}
export declare class ReviewActionDto {
    note?: string;
}
export declare class PublishDto {
    url?: string;
}
export declare class ArticlesController {
    private readonly articles;
    constructor(articles: ArticlesService);
    list(projectId?: string): Promise<import("../../entities").Article[]>;
    findOne(id: number): Promise<import("../../entities").Article>;
    outline(dto: OutlineDto): Promise<{
        taskId: number;
        projectId: number;
        outline: import("./articles.service").OutlineDraft;
        ragChunks: number;
        model: any;
        provider: any;
        latencyMs: number;
    }>;
    create(dto: GenerateArticleDto): Promise<{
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
    }>;
    update(id: number, dto: UpdateArticleDto): Promise<import("../../entities").Article>;
    remove(id: number): Promise<{
        id: number;
    }>;
    submit(id: number): Promise<import("../../entities").Article>;
    approve(id: number, dto: ReviewActionDto): Promise<import("../../entities").Article>;
    reject(id: number, dto: ReviewActionDto): Promise<import("../../entities").Article>;
    publish(id: number, dto: PublishDto): Promise<import("../../entities").Article>;
}
