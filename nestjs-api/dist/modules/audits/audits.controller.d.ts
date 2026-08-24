import { AuditsService } from './audits.service';
export declare class RunAuditDto {
    html?: string;
    url?: string;
    keyword?: string;
    project_id?: number;
}
export declare class AuditsController {
    private readonly audits;
    constructor(audits: AuditsService);
    list(projectId?: string): Promise<import("../../entities").AuditReport[]>;
    findOne(id: number): Promise<import("../../entities").AuditReport>;
    run(dto: RunAuditDto): Promise<{
        taskId: number;
        reportId: number;
        url: string | null;
        score: number;
        categoryScores: Record<string, number>;
        issues: import("./audits.service").AuditIssue[];
        suggestions: string[];
        latencyMs: number;
    }>;
}
