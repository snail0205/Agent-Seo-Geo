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
    listSites(projectId: number): Promise<SiteView[]>;
    createSite(projectId: number, dto: {
        name: string;
        kind: string;
        base_url?: string;
        username?: string;
        secret?: string;
        default_status?: string;
    }): Promise<SiteView>;
    updateSite(id: number, dto: {
        name?: string;
        base_url?: string;
        username?: string;
        secret?: string;
        default_status?: string;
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
    publishArticle(input: {
        articleId: number;
        siteId: number;
        status?: 'draft' | 'publish';
        slug?: string;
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
    }>;
    articleRecords(articleId: number): Promise<CmsPublishRecord[]>;
    projectRecords(projectId: number, limit?: number): Promise<CmsPublishRecord[]>;
    private assertKind;
    private loadConfig;
    private slugify;
    private toView;
}
