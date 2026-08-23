export declare class Project {
    id: number;
    name: string;
    domain: string | null;
    language: string;
    createdAt: Date;
}
export declare class Keyword {
    id: number;
    project: Project;
    keyword: string;
    searchVolume: number;
    kdScore: number;
    intent: string | null;
    clusterId: number | null;
    priorityScore: number;
    status: string;
    createdAt: Date;
}
export declare class AiTask {
    id: number;
    taskType: string;
    status: string;
    stage: string | null;
    inputJson: Record<string, unknown> | null;
    outputJson: Record<string, unknown> | null;
    errorMessage: string | null;
    traceId: string | null;
    modelProvider: string | null;
    modelName: string | null;
    durationMs: number | null;
    createdAt: Date;
    startedAt: Date | null;
    finishedAt: Date | null;
}
