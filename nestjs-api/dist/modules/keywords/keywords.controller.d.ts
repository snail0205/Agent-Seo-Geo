import { KeywordsService } from './keywords.service';
export declare class ExpandDto {
    seed: string;
    count: number;
    project_id?: number;
}
export declare class AnalyzeDto {
    project_id?: number;
}
export declare class KeywordsController {
    private readonly keywords;
    constructor(keywords: KeywordsService);
    list(projectId?: string): Promise<import("../../entities").Keyword[]>;
    expand(dto: ExpandDto): Promise<{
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
        clustering: import("./keywords.service").ClusterMeta | null;
        serpStatus: any;
        serpResultCount: any;
        serpMessage: any;
    }>;
    analyze(dto: AnalyzeDto): Promise<{
        taskId: null;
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
        clustering: import("./keywords.service").ClusterMeta | null;
    }>;
}
