import { BacklinksService } from './backlinks.service';
export declare class CreateBacklinkDto {
    source_url: string;
    target_url: string;
    referring_domain?: string;
    anchor_text?: string;
    status?: string;
    notes?: string;
    project_id?: number;
}
export declare class BatchRowDto {
    source_url: string;
    target_url: string;
    referring_domain?: string;
    anchor_text?: string;
    status?: string;
    notes?: string;
}
export declare class BatchCreateBacklinkDto {
    rows: BatchRowDto[];
    project_id?: number;
}
export declare class CheckBacklinkDto {
    ids?: number[];
    project_id?: number;
}
export declare class UpdateBacklinkDto {
    status?: string;
    referring_domain?: string;
    anchor_text?: string;
    notes?: string;
}
export declare class BacklinksController {
    private readonly backlinks;
    constructor(backlinks: BacklinksService);
    list(projectId?: string, status?: string, domain?: string, q?: string): Promise<{
        id: number;
        sourceUrl: string;
        targetUrl: string;
        referringDomain: string | null;
        anchorText: string | null;
        status: string;
        firstSeenAt: Date | null;
        lastSeenAt: Date | null;
        notes: string | null;
        lastCheckedAt: Date | null;
        checkResult: string | null;
        createdAt: Date;
    }[]>;
    stats(projectId?: string): Promise<{
        referringDomains: number;
        uniqueAnchors: number;
        topDomains: {
            domain: string;
            count: number;
        }[];
        topAnchors: {
            anchor: string;
            count: number;
        }[];
        total: number;
    }>;
    create(dto: CreateBacklinkDto): Promise<{
        id: number;
        sourceUrl: string;
        targetUrl: string;
        referringDomain: string | null;
        anchorText: string | null;
        status: string;
        firstSeenAt: Date | null;
        lastSeenAt: Date | null;
        notes: string | null;
        lastCheckedAt: Date | null;
        checkResult: string | null;
        createdAt: Date;
    }>;
    batch(dto: BatchCreateBacklinkDto): Promise<{
        created: unknown[];
        failed: {
            index: number;
            error: string;
        }[];
        total: number;
    }>;
    check(dto: CheckBacklinkDto): Promise<{
        id: number;
        found: boolean;
        status: string;
        checkResult: string;
        error?: string;
    }[]>;
    update(id: number, dto: UpdateBacklinkDto): Promise<{
        id: number;
        sourceUrl: string;
        targetUrl: string;
        referringDomain: string | null;
        anchorText: string | null;
        status: string;
        firstSeenAt: Date | null;
        lastSeenAt: Date | null;
        notes: string | null;
        lastCheckedAt: Date | null;
        checkResult: string | null;
        createdAt: Date;
    }>;
    remove(id: number): Promise<{
        id: number;
    }>;
}
