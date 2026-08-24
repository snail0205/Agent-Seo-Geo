import { Repository } from "typeorm";
import { AiTask, AuditReport } from '../../entities';
import { AiClientService } from '../../common/ai-client.service';
import { ProjectsService } from "../projects/projects.service";
export interface AuditIssue {
    type: string;
    severity: 'high' | 'medium' | 'low';
    message: string;
    suggestions: string;
}
export declare class AuditsService {
    private readonly reports;
    private readonly tasks;
    private readonly ai;
    private readonly projects;
    constructor(reports: Repository<AuditReport>, tasks: Repository<AiTask>, ai: AiClientService, projects: ProjectsService);
    list(projectId?: number): Promise<AuditReport[]>;
    findOne(id: number): Promise<AuditReport>;
    run(dto: {
        html?: string;
        url?: string;
        keyword?: string;
        project_id?: number;
    }): Promise<{
        taskId: number;
        reportId: number;
        url: string | null;
        score: number;
        categoryScores: Record<string, number>;
        issues: AuditIssue[];
        suggestions: string[];
        latencyMs: number;
    }>;
    private fetchHtml;
}
