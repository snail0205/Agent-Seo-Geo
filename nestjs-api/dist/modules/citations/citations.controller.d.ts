import { CitationsService } from './citations.service';
export declare class CreateCitationDto {
    source: string;
    query: string;
    cited_url?: string;
    snippet?: string;
    status?: string;
    project_id?: number;
}
export declare class BatchRowDto {
    source?: string;
    query?: string;
    cited_url?: string;
    snippet?: string;
    status?: string;
}
export declare class BatchCreateCitationDto {
    rows: BatchRowDto[];
    project_id?: number;
}
export declare class UpdateCitationDto {
    source?: string;
    query?: string;
    cited_url?: string;
    snippet?: string;
    status?: string;
}
export declare class CitationsController {
    private readonly citations;
    constructor(citations: CitationsService);
    list(projectId?: string, source?: string, status?: string, q?: string): Promise<{
        id: number;
        source: string;
        query: string;
        citedUrl: string | null;
        snippet: string | null;
        status: string;
        foundAt: Date | null;
        createdAt: Date;
    }[]>;
    stats(projectId?: string): Promise<{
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
    create(dto: CreateCitationDto): Promise<{
        id: number;
        source: string;
        query: string;
        citedUrl: string | null;
        snippet: string | null;
        status: string;
        foundAt: Date | null;
        createdAt: Date;
    }>;
    batch(dto: BatchCreateCitationDto): Promise<{
        created: unknown[];
        failed: {
            index: number;
            error: string;
        }[];
        total: number;
    }>;
    update(id: number, dto: UpdateCitationDto): Promise<{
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
}
