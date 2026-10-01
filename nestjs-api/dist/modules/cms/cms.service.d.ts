import { OnModuleInit } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Article, CmsPublishRecord, CmsSite } from '../../entities';
export interface SiteView {
    id: number;
    projectId: number;
    name: string;
    kind: string;
    baseUrl: string | null;
    username: string | null;
    hasSecret: boolean;
    defaultStatus: string;
    aiDisclosure: string;
    isActive: boolean;
    createdAt: Date;
}
export declare class CmsService implements OnModuleInit {
    private readonly sites;
    private readonly records;
    private readonly articles;
    private readonly logger;
    constructor(sites: Repository<CmsSite>, records: Repository<CmsPublishRecord>, articles: Repository<Article>);
    onModuleInit(): void;
    private encryptSecretOrFail;
    listSites(projectId: number): Promise<SiteView[]>;
    createSite(projectId: number, dto: {
        name: string;
        kind: string;
        base_url?: string;
        username?: string;
        secret?: string;
        default_status?: string;
        ai_disclosure?: string;
    }): Promise<SiteView>;
    updateSite(id: number, dto: {
        name?: string;
        base_url?: string;
        username?: string;
        secret?: string;
        default_status?: string;
        ai_disclosure?: string;
        is_active?: boolean;
    }): Promise<SiteView>;
    removeSite(id: number): Promise<{
        id: number;
    }>;
    testSite(id: number): Promise<{
        ok: boolean;
        message: string;
        detail?: unknown;
        siteId: number;
        kind: string;
    }>;
    siteDisclosure(id: number): Promise<{
        siteId: number;
        aiDisclosure: string;
        label: string;
    }>;
    publishArticle(input: {
        articleId: number;
        siteId: number;
        status?: 'draft' | 'publish';
        slug?: string;
        ai_disclosure?: string;
    }): Promise<{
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
    articleRecords(articleId: number): Promise<CmsPublishRecord[]>;
    projectRecords(projectId: number, limit?: number): Promise<CmsPublishRecord[]>;
    private assertKind;
    private loadConfig;
    private slugify;
    private toView;
}
