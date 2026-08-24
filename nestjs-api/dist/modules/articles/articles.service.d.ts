import { Repository } from 'typeorm';
import { AiTask, Article } from '../../entities';
import { AiClientService } from '../../common/ai-client.service';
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
    private readonly ai;
    private readonly projects;
    constructor(articles: Repository<Article>, tasks: Repository<AiTask>, ai: AiClientService, projects: ProjectsService);
    list(projectId?: number): Promise<Article[]>;
    findOne(id: number): Promise<Article>;
    update(id: number, dto: {
        title?: string;
        content_html?: string;
        review_notes?: string;
    }): Promise<Article>;
    remove(id: number): Promise<{
        id: number;
    }>;
    private assertTransition;
    submitReview(id: number): Promise<Article>;
    approve(id: number, note?: string): Promise<Article>;
    reject(id: number, note: string): Promise<Article>;
    publish(id: number, url?: string): Promise<Article>;
    generateOutline(dto: {
        keyword: string;
        intent?: string;
        project_id?: number;
        with_rag?: boolean;
    }): Promise<{
        taskId: number;
        projectId: number;
        outline: OutlineDraft;
        ragChunks: number;
        model: any;
        provider: any;
        latencyMs: number;
    }>;
    generateArticle(dto: {
        keyword: string;
        outline: OutlineDraft;
        context_chunks?: RagChunk[];
        project_id?: number;
        keyword_id?: number;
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
    }>;
}
export {};
