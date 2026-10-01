import { TasksService } from '../tasks/tasks.service';
import { AuditsService } from './audits.service';
export declare class RunAuditDto {
    html?: string;
    url?: string;
    keyword?: string;
    project_id?: number;
    async?: boolean;
}
export declare class RewriteAuditDto {
    html?: string;
    url?: string;
    keyword?: string;
    project_id?: number;
    async?: boolean;
}
export declare class AuditsController {
    private readonly audits;
    private readonly tasks;
    constructor(audits: AuditsService, tasks: TasksService);
    private enqueue;
    list(projectId?: string): Promise<import("../../entities").AuditReport[]>;
    geoSummary(projectId?: string): Promise<{
        totalAudits: number;
        avgGeoScore: number;
        best: number | null;
        worst: number | null;
        coverage: number;
        checks: {
            label: string;
            passed: number;
            total: number;
            rate: number;
        }[];
        trend: {
            date: string;
            avgScore: number | null;
            count: number;
        }[];
        recent: {
            id: number;
            url: string | null;
            seoScore: number;
            geoScore: number;
            checks: import("./audits.service").GeoCheck[];
            createdAt: Date;
        }[];
    }>;
    findOne(id: number): Promise<import("../../entities").AuditReport>;
    run(dto: RunAuditDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
        taskId: number;
        reportId: number;
        url: string | null;
        score: number;
        geo: import("./audits.service").GeoReport | null;
        categoryScores: Record<string, number>;
        issues: import("./audits.service").AuditIssue[];
        suggestions: string[];
        latencyMs: number;
    }>;
    rewrite(dto: RewriteAuditDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }> | Promise<{
        taskId: number;
        suggestions: import("./audits.service").RewriteSuggestion[];
        model: string | null;
        provider: string | null;
        latencyMs: number;
        modelError: string | null;
        auditScore: number | null;
        issueCount: number;
    }>;
}
