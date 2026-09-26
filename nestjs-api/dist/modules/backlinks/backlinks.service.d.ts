import { Repository } from 'typeorm';
import { Backlink } from '../../entities';
import { TaskProgressService } from '../../common/task-progress.service';
import { ProjectsService } from '../projects/projects.service';
export declare const BACKLINK_STATUSES: readonly ["live", "nofollow", "pending", "lost"];
export interface CreateBacklinkInput {
    source_url: string;
    target_url: string;
    referring_domain?: string;
    anchor_text?: string;
    status?: string;
    notes?: string;
    project_id?: number;
}
export interface UpdateBacklinkInput {
    status?: string;
    referring_domain?: string;
    anchor_text?: string;
    notes?: string;
}
export declare class BacklinksService {
    private readonly backlinks;
    private readonly projects;
    private readonly progress;
    constructor(backlinks: Repository<Backlink>, projects: ProjectsService, progress: TaskProgressService);
    list(projectId?: number, status?: string, domain?: string, q?: string): Promise<{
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
    stats(projectId?: number): Promise<{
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
    create(dto: CreateBacklinkInput): Promise<{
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
    batch(rows: CreateBacklinkInput[], projectId?: number): Promise<{
        created: unknown[];
        failed: {
            index: number;
            error: string;
        }[];
        total: number;
    }>;
    check(ids?: number[], projectId?: number, taskId?: number): Promise<{
        id: number;
        found: boolean;
        status: string;
        checkResult: string;
        error?: string;
    }[]>;
    private isBacklinkLive;
    update(id: number, dto: UpdateBacklinkInput): Promise<{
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
    private extractDomain;
    private toClient;
}
