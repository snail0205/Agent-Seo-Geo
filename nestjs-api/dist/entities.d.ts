export declare class Project {
    id: number;
    name: string;
    domain: string | null;
    language: string;
    ownerId: number | null;
    createdAt: Date;
}
export declare class ProjectMember {
    id: number;
    projectId: number;
    userId: number;
    role: string;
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
    clusterName: string | null;
    clusterSimilarity: number | null;
    priorityScore: number;
    source: string;
    groundedTerms: string[] | null;
    status: string;
    createdAt: Date;
}
export declare class Article {
    id: number;
    project: Project;
    keyword: Keyword | null;
    title: string | null;
    contentHtml: string | null;
    outlineJson: Record<string, unknown> | null;
    status: string;
    modelProvider: string | null;
    modelName: string | null;
    confidence: number | null;
    seoScore: number | null;
    aiGenerated: boolean;
    aiDisclosure: string | null;
    aiMarkedAt: Date | null;
    confidenceReasons: Array<Record<string, unknown>> | null;
    confidenceAdjustedAt: Date | null;
    confidenceAdjustedBy: string | null;
    reviewNotes: string | null;
    reviewedAt: Date | null;
    publishedUrl: string | null;
    publishedAt: Date | null;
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
    fallbackCount: number;
    progress: number;
    stagesJson: Array<{
        stage: string;
        at: string;
        progress: number;
        durationMs: number | null;
    }> | null;
    attempts: number;
    updatedAt: Date | null;
    createdAt: Date;
    startedAt: Date | null;
    finishedAt: Date | null;
}
export declare class ArticleRevision {
    id: number;
    articleId: number;
    projectId: number | null;
    kind: string;
    stageKey: string | null;
    source: string;
    notes: string | null;
    createdAt: Date;
}
export declare class AuditReport {
    id: number;
    project: Project;
    url: string | null;
    auditType: string;
    resultJson: Record<string, unknown> | null;
    score: number;
    geoScore: number | null;
    createdAt: Date;
}
export declare class ModelConfig {
    id: number;
    provider: string;
    modelName: string;
    baseUrl: string | null;
    apiKey: string | null;
    capability: string;
    temperature: number | null;
    maxTokens: number;
    isDefault: boolean;
    isActive: boolean;
    createdAt: Date;
}
export declare class Backlink {
    id: number;
    project: Project;
    sourceUrl: string;
    targetUrl: string;
    referringDomain: string | null;
    anchorText: string | null;
    status: string;
    firstSeenAt: Date | null;
    lastSeenAt: Date | null;
    notes: string | null;
    lastCheckedAt: Date | null;
    checkResult: string | null;
    createdAt: Date;
}
export declare class Competitor {
    id: number;
    project: Project;
    url: string;
    domain: string | null;
    label: string | null;
    status: string;
    seoScore: number | null;
    geoScore: number | null;
    wordCount: number | null;
    h2Count: number | null;
    resultJson: Record<string, unknown> | null;
    errorMessage: string | null;
    lastAnalyzedAt: Date | null;
    createdAt: Date;
}
export declare class Citation {
    id: number;
    project: Project | null;
    source: string;
    query: string;
    citedUrl: string | null;
    snippet: string | null;
    status: string;
    foundAt: Date | null;
    createdAt: Date;
}
export declare class User {
    id: number;
    email: string;
    passwordHash: string;
    displayName: string | null;
    role: string;
    isActive: boolean;
    lastLoginAt: Date | null;
    createdAt: Date;
}
export declare class Session {
    id: number;
    userId: number;
    tokenHash: string;
    expiresAt: Date;
    revokedAt: Date | null;
    lastSeenAt: Date | null;
    ip: string | null;
    userAgent: string | null;
    createdAt: Date;
}
export declare class CmsSite {
    id: number;
    projectId: number;
    name: string;
    kind: string;
    baseUrl: string | null;
    username: string | null;
    secretCipher: string | null;
    defaultStatus: string;
    aiDisclosure: string;
    isActive: boolean;
    createdAt: Date;
}
export declare class CmsPublishRecord {
    id: number;
    projectId: number;
    articleId: number;
    siteId: number | null;
    siteKind: string;
    remoteId: string | null;
    remoteUrl: string | null;
    status: string;
    errorMessage: string | null;
    disclosure: string | null;
    durationMs: number | null;
    createdAt: Date;
}
