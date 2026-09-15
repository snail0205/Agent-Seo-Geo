import { Repository } from 'typeorm';
import { Citation } from '../../entities';
import { ProjectsService } from '../projects/projects.service';
export declare const CITATION_SOURCES: readonly ["perplexity", "chatgpt", "gemini", "other"];
export declare const CITATION_STATUSES: readonly ["visible", "missing"];
export interface CreateCitationInput {
    source: string;
    query: string;
    cited_url?: string;
    snippet?: string;
    status?: string;
    project_id?: number;
}
export interface UpdateCitationInput {
    source?: string;
    query?: string;
    cited_url?: string;
    snippet?: string;
    status?: string;
}
export interface BatchCitationRow {
    source?: string;
    query?: string;
    cited_url?: string;
    snippet?: string;
    status?: string;
    project_id?: number;
}
export declare class CitationsService {
    private readonly citations;
    private readonly projects;
    constructor(citations: Repository<Citation>, projects: ProjectsService);
    list(projectId?: number, source?: string, status?: string, q?: string): Promise<{
        id: number;
        source: string;
        query: string;
        citedUrl: string | null;
        snippet: string | null;
        status: string;
        foundAt: Date | null;
        createdAt: Date;
    }[]>;
    stats(projectId?: number): Promise<{
        total: number;
        visible: number;
        missing: number;
        visibilityRate: number;
        bySource: {
            rate: number;
            source: string;
            total: number;
            visible: number;
        }[];
        topUrls: {
            url: string;
            count: number;
        }[];
    }>;
    create(dto: CreateCitationInput): Promise<{
        id: number;
        source: string;
        query: string;
        citedUrl: string | null;
        snippet: string | null;
        status: string;
        foundAt: Date | null;
        createdAt: Date;
    }>;
    batch(rows: BatchCitationRow[], projectId?: number): Promise<{
        created: unknown[];
        failed: {
            index: number;
            error: string;
        }[];
        total: number;
    }>;
    update(id: number, dto: UpdateCitationInput): Promise<{
        id: number;
        source: string;
        query: string;
        citedUrl: string | null;
        snippet: string | null;
        status: string;
        foundAt: Date | null;
        createdAt: Date;
    }>;
    remove(id: number): Promise<{
        id: number;
    }>;
    private toClient;
}
