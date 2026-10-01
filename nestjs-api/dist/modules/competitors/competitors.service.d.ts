import { Repository } from 'typeorm';
import { AiTask, Competitor } from '../../entities';
import { AiClientService } from '../../common/ai-client.service';
import { TaskProgressService } from '../../common/task-progress.service';
import { ProjectsService } from '../projects/projects.service';
export interface CreateCompetitorInput {
    url: string;
    label?: string;
    project_id?: number;
}
export interface CompetitorMetrics {
    url?: string | null;
    title?: string;
    title_length?: number;
    description?: string;
    word_count?: number;
    h2_count?: number;
    headings?: Record<string, string[]>;
    heading_counts?: Record<string, number>;
    images?: {
        total: number;
        missing_alt: number;
    };
    lists?: {
        ul: number;
        ol: number;
        li: number;
    };
    tables?: number;
    has_faq?: boolean;
    schema_types?: string[];
    links?: {
        internal: number;
        external: number;
    };
    keywords?: Array<{
        term: string;
        count: number;
    }>;
    seo_score?: number;
    geo_score?: number;
    seo_issues?: Array<{
        type: string;
        severity: string;
        message: string;
    }>;
}
export declare class CompetitorsService {
    private readonly competitors;
    private readonly tasks;
    private readonly ai;
    private readonly projects;
    private readonly progress;
    constructor(competitors: Repository<Competitor>, tasks: Repository<AiTask>, ai: AiClientService, projects: ProjectsService, progress: TaskProgressService);
    list(projectId?: number): Promise<{
        id: number;
        url: string;
        domain: string | null;
        label: string | null;
        status: string;
        seoScore: number | null;
        geoScore: number | null;
        wordCount: number | null;
        h2Count: number | null;
        tables: number;
        hasFaq: boolean;
        lists: {
            ul: number;
            ol: number;
            li: number;
        };
        images: {
            total: number;
            missing_alt: number;
        };
        schemaTypes: string[];
        title: string | null;
        keywords: {
            term: string;
            count: number;
        }[];
        errorMessage: string | null;
        lastAnalyzedAt: Date | null;
        createdAt: Date;
    }[]>;
    stats(projectId?: number): Promise<{
        total: number;
        analyzed: number;
        pending: number;
        failed: number;
        avgWordCount: number;
        avgSeoScore: number;
        avgGeoScore: number;
        withTable: number;
        withFaq: number;
    }>;
    create(dto: CreateCompetitorInput): Promise<{
        id: number;
        url: string;
        domain: string | null;
        label: string | null;
        status: string;
        seoScore: number | null;
        geoScore: number | null;
        wordCount: number | null;
        h2Count: number | null;
        tables: number;
        hasFaq: boolean;
        lists: {
            ul: number;
            ol: number;
            li: number;
        };
        images: {
            total: number;
            missing_alt: number;
        };
        schemaTypes: string[];
        title: string | null;
        keywords: {
            term: string;
            count: number;
        }[];
        errorMessage: string | null;
        lastAnalyzedAt: Date | null;
        createdAt: Date;
    }>;
    projectIdOf(id: number): Promise<number>;
    analyze(id: number, keyword?: string, taskId?: number): Promise<{
        taskId: number;
        id: number;
        url: string;
        domain: string | null;
        label: string | null;
        status: string;
        seoScore: number | null;
        geoScore: number | null;
        wordCount: number | null;
        h2Count: number | null;
        tables: number;
        hasFaq: boolean;
        lists: {
            ul: number;
            ol: number;
            li: number;
        };
        images: {
            total: number;
            missing_alt: number;
        };
        schemaTypes: string[];
        title: string | null;
        keywords: {
            term: string;
            count: number;
        }[];
        errorMessage: string | null;
        lastAnalyzedAt: Date | null;
        createdAt: Date;
    }>;
    analyzeAll(projectId?: number, ids?: number[], keyword?: string, taskId?: number): Promise<{
        total: number;
        succeeded: number;
        failed: number;
        results: {
            id: number;
            ok: boolean;
            error?: string;
        }[];
    }>;
    gap(dto: {
        url?: string;
        html?: string;
        keyword?: string;
        competitor_ids?: number[];
        project_id?: number;
        task_id?: number;
    }): Promise<{
        taskId: number;
        keyword: string | null;
        ownUrl: string | null;
        own: Record<string, unknown> | null;
        rivalCount: number;
        rivals: {
            id: number;
            url: string;
            domain: string | null;
            label: string | null;
        }[];
        comparison: unknown[];
        uncoveredHeadings: unknown[];
        gaps: unknown[];
        outlineAdditions: unknown[];
        recommendations: unknown[];
        model: string | null;
        provider: string | null;
        latencyMs: number;
        modelError: string | null;
    }>;
    remove(id: number): Promise<{
        id: number;
    }>;
    private fetchOwn;
    private toClient;
}
