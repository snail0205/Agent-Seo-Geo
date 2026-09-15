import { Repository } from 'typeorm';
import { AiTask, Article, AuditReport, Backlink, Citation, Keyword } from '../../entities';
import { ProjectsService } from '../projects/projects.service';
export declare const REPORT_FORMATS: readonly ["json", "markdown", "csv"];
export type ReportFormat = (typeof REPORT_FORMATS)[number];
export declare const ARTICLE_STATUS_LABELS: Record<string, string>;
export declare const INTENT_LABELS: Record<string, string>;
export declare const TASK_TYPE_LABELS: Record<string, string>;
export declare const BACKLINK_STATUS_LABELS: Record<string, string>;
interface CountItem {
    key: string;
    label: string;
    count: number;
}
export interface ReportSummary {
    generatedAt: string;
    days: number | null;
    project: {
        id: number;
        name: string;
        domain: string | null;
    } | null;
    content: {
        articles: number;
        published: number;
        avgSeoScore: number;
        seoScored: number;
        byStatus: CountItem[];
        models: Array<{
            model: string;
            count: number;
        }>;
    };
    keywords: {
        total: number;
        clusters: number;
        avgPriority: number;
        avgVolume: number;
        byIntent: CountItem[];
        topPriority: Array<{
            keyword: string;
            priorityScore: number;
            intent: string | null;
            intentLabel: string;
            searchVolume: number;
        }>;
    };
    geo: {
        audits: number;
        geoCovered: number;
        avgGeoScore: number;
        avgSeoScore: number;
        best: number | null;
        worst: number | null;
        coverage: number;
        checks: Array<{
            label: string;
            labelText: string;
            passed: number;
            total: number;
            rate: number;
        }>;
    };
    citations: {
        total: number;
        visible: number;
        missing: number;
        visibilityRate: number;
        bySource: Array<{
            source: string;
            total: number;
            visible: number;
            rate: number;
        }>;
    };
    backlinks: {
        total: number;
        live: number;
        lost: number;
        pending: number;
        nofollow: number;
        liveRate: number;
        topDomains: Array<{
            domain: string;
            count: number;
        }>;
    };
    tasks: {
        total: number;
        failed: number;
        running: number;
        fallbackCount: number;
        avgDurationMs: number;
        byType: Array<{
            taskType: string;
            label: string;
            total: number;
            failed: number;
            fallbackCount: number;
            avgDurationMs: number;
        }>;
    };
}
export declare class ReportsService {
    private readonly articles;
    private readonly keywords;
    private readonly audits;
    private readonly citations;
    private readonly backlinks;
    private readonly tasks;
    private readonly projects;
    constructor(articles: Repository<Article>, keywords: Repository<Keyword>, audits: Repository<AuditReport>, citations: Repository<Citation>, backlinks: Repository<Backlink>, tasks: Repository<AiTask>, projects: ProjectsService);
    private sinceDate;
    private countBy;
    summary(projectId?: number, days?: number): Promise<ReportSummary>;
    export(projectId: number | undefined, format: string, days?: number): Promise<{
        filename: string;
        contentType: string;
        content: string;
    }>;
    private toMarkdown;
    private toCsv;
    private csvCell;
}
export {};
