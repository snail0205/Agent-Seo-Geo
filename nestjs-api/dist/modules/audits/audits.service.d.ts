import { Repository } from "typeorm";
import { AiTask, AuditReport } from '../../entities';
import { AiClientService } from '../../common/ai-client.service';
import { TaskProgressService } from '../../common/task-progress.service';
import { ProjectsService } from "../projects/projects.service";
export interface AuditIssue {
    type: string;
    severity: 'high' | 'medium' | 'low';
    message: string;
    suggestions: string;
}
export interface RewriteSuggestion {
    category: string;
    target: string;
    issue: string;
    current: string;
    recommendation: string;
    reason: string;
}
export interface GeoCheck {
    label: string;
    ok: boolean;
    detail: string;
}
export interface GeoReport {
    score: number;
    checks: GeoCheck[];
}
export declare class AuditsService {
    private readonly reports;
    private readonly tasks;
    private readonly ai;
    private readonly projects;
    private readonly progress;
    constructor(reports: Repository<AuditReport>, tasks: Repository<AiTask>, ai: AiClientService, projects: ProjectsService, progress: TaskProgressService);
    list(projectId?: number): Promise<AuditReport[]>;
    findOne(id: number): Promise<AuditReport>;
    run(dto: {
        html?: string;
        url?: string;
        keyword?: string;
        project_id?: number;
        task_id?: number;
    }): Promise<{
        taskId: number;
        reportId: number;
        url: string | null;
        score: number;
        geo: GeoReport | null;
        categoryScores: Record<string, number>;
        issues: AuditIssue[];
        suggestions: string[];
        latencyMs: number;
    }>;
    rewrite(dto: {
        html?: string;
        url?: string;
        keyword?: string;
        project_id?: number;
        task_id?: number;
    }): Promise<{
        taskId: number;
        suggestions: RewriteSuggestion[];
        model: string | null;
        provider: string | null;
        latencyMs: number;
        modelError: string | null;
        auditScore: number | null;
        issueCount: number;
    }>;
    geoSummary(projectId?: number): Promise<{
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
            checks: GeoCheck[];
            createdAt: Date;
        }[];
    }>;
    private fetchHtml;
}
