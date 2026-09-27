import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.service';
import { ProjectAccessService } from '../projects/project-access.service';
import { CmsService } from './cms.service';
type AuthedRequest = Request & {
    user?: AuthUser;
};
export declare class CreateCmsSiteDto {
    project_id: number;
    name: string;
    kind: string;
    base_url?: string;
    username?: string;
    secret?: string;
    default_status?: string;
    ai_disclosure?: string;
}
export declare class UpdateCmsSiteDto {
    project_id: number;
    name?: string;
    base_url?: string;
    username?: string;
    secret?: string;
    default_status?: string;
    ai_disclosure?: string;
    is_active?: boolean;
}
export declare class CmsProjectRefDto {
    project_id: number;
}
export declare class PublishArticleDto {
    project_id: number;
    article_id: number;
    site_id: number;
    status?: 'draft' | 'publish';
    slug?: string;
    ai_disclosure?: string;
}
export declare class CmsController {
    private readonly cms;
    private readonly access;
    constructor(cms: CmsService, access: ProjectAccessService);
    listSites(projectId: string, req: AuthedRequest): Promise<import("./cms.service").SiteView[]>;
    createSite(dto: CreateCmsSiteDto, req: AuthedRequest): Promise<import("./cms.service").SiteView>;
    updateSite(id: number, dto: UpdateCmsSiteDto, req: AuthedRequest): Promise<import("./cms.service").SiteView>;
    removeSite(id: number, projectId: string, req: AuthedRequest): Promise<{
        id: number;
    }>;
    testSite(id: number, dto: CmsProjectRefDto, req: AuthedRequest): Promise<{
        ok: boolean;
        message: string;
        detail?: unknown;
        siteId: number;
        kind: string;
    }>;
    siteDisclosure(id: number, projectId: string, req: AuthedRequest): Promise<{
        siteId: number;
        aiDisclosure: string;
        label: string;
    }>;
    publish(dto: PublishArticleDto, req: AuthedRequest): Promise<{
        recordId: number;
        status: string;
        site: {
            id: number;
            name: string;
            kind: string;
        };
        remoteId: string | null;
        remoteUrl: string | null;
        articleStatus: string;
        durationMs: number;
        ai: {
            generated: boolean;
            disclosure: "none" | "meta" | "jsonld" | "visible";
            disclosureLabel: string;
            markers: string[];
            alreadyMarked: boolean;
            confidence: number | null;
            lowConfidence: boolean;
            note: string | null;
        };
    }>;
    records(projectId: string, limit: string, req: AuthedRequest): Promise<import("../../entities").CmsPublishRecord[]>;
    articleRecords(articleId: number, projectId: string, req: AuthedRequest): Promise<import("../../entities").CmsPublishRecord[]>;
    private requireProjectId;
}
export {};
