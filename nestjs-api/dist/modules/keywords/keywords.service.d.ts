import { Repository } from 'typeorm';
import { AiTask, Keyword } from '../../entities';
import { AiClientService } from '../../common/ai-client.service';
import { ProjectsService } from '../projects/projects.service';
export declare class KeywordsService {
    private readonly keywords;
    private readonly tasks;
    private readonly ai;
    private readonly projects;
    constructor(keywords: Repository<Keyword>, tasks: Repository<AiTask>, ai: AiClientService, projects: ProjectsService);
    list(projectId?: number): Promise<Keyword[]>;
    expand(seed: string, count: number, projectId?: number): Promise<{
        taskId: number;
        projectId: number;
        keywords: {
            id: number;
            keyword: string;
            intent: string | null;
            searchVolume: number;
            kdScore: number;
            clusterId: number | null;
            clusterName: string | null;
            priorityScore: number;
        }[];
        model: any;
        provider: any;
        latencyMs: number;
    }>;
    analyze(projectId?: number): Promise<{
        taskId: null;
        projectId: number;
        keywords: never[];
        model?: undefined;
        provider?: undefined;
        latencyMs?: undefined;
    } | {
        taskId: number;
        projectId: number;
        keywords: {
            id: number;
            keyword: string;
            intent: string | null;
            searchVolume: number;
            kdScore: number;
            clusterId: number | null;
            clusterName: string | null;
            priorityScore: number;
        }[];
        model: any;
        provider: any;
        latencyMs: number;
    }>;
    private toClient;
}
