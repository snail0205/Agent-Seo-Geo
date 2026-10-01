import { Repository } from 'typeorm';
import { AiTask, Keyword } from '../../entities';
import { AiClientService } from '../../common/ai-client.service';
import { TaskProgressService } from '../../common/task-progress.service';
import { ProjectsService } from '../projects/projects.service';
export interface ClusterMeta {
    method: 'vector' | 'label';
    embed_model?: string | null;
    embed_provider?: string | null;
    threshold?: number | null;
}
export declare class KeywordsService {
    private readonly keywords;
    private readonly tasks;
    private readonly ai;
    private readonly projects;
    private readonly progress;
    constructor(keywords: Repository<Keyword>, tasks: Repository<AiTask>, ai: AiClientService, projects: ProjectsService, progress: TaskProgressService);
    list(projectId?: number): Promise<Keyword[]>;
    expand(seed: string, count: number, projectId?: number, taskId?: number): Promise<{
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
            clusterSimilarity: number | null;
            priorityScore: number;
            source: string;
            groundedTerms: string[];
        }[];
        model: any;
        provider: any;
        latencyMs: number;
        clustering: ClusterMeta | null;
        serpStatus: any;
        serpResultCount: any;
        serpMessage: any;
    }>;
    analyze(projectId?: number, taskId?: number): Promise<{
        taskId: number | null;
        projectId: number;
        keywords: never[];
        model?: undefined;
        provider?: undefined;
        latencyMs?: undefined;
        clustering?: undefined;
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
            clusterSimilarity: number | null;
            priorityScore: number;
            source: string;
            groundedTerms: string[];
        }[];
        model: any;
        provider: any;
        latencyMs: number;
        clustering: ClusterMeta | null;
    }>;
    private toClient;
}
