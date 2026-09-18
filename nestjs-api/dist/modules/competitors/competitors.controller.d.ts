import { CompetitorsService } from './competitors.service';
export declare class CreateCompetitorDto {
    url: string;
    label?: string;
    project_id?: number;
}
export declare class AnalyzeCompetitorDto {
    keyword?: string;
}
export declare class AnalyzeAllDto {
    project_id?: number;
    ids?: number[];
    keyword?: string;
}
export declare class GapAnalysisDto {
    url?: string;
    html?: string;
    keyword?: string;
    competitor_ids?: number[];
    project_id?: number;
}
export declare class CompetitorsController {
    private readonly competitors;
    constructor(competitors: CompetitorsService);
    list(projectId?: string): Promise<{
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
    stats(projectId?: string): Promise<{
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
    create(dto: CreateCompetitorDto): Promise<{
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
    analyzeAll(dto: AnalyzeAllDto): Promise<{
        total: number;
        succeeded: number;
        failed: number;
        results: {
            id: number;
            ok: boolean;
            error?: string;
        }[];
    }>;
    gap(dto: GapAnalysisDto): Promise<{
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
    analyze(id: number, dto: AnalyzeCompetitorDto): Promise<{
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
    remove(id: number): Promise<{
        id: number;
    }>;
}
