import { KeywordsService } from './keywords.service';
export declare class ExpandDto {
    seed: string;
    count: number;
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
        }[];
        model: any;
        provider: any;
        latencyMs: number;
    }>;
}
