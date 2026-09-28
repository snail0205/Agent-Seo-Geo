interface AiResponse {
    status: 'success' | 'error';
    trace_id?: string;
    duration_ms?: number;
    data: any;
    error?: {
        code: string;
        message: string;
    } | null;
}
interface RagChunk {
    source_url: string;
    chunk: string;
}
export declare class AiClientService {
    private readonly logger;
    private readonly baseUrls;
    private readonly token;
    private cursor;
    expandKeywords(seed: string, count: number): Promise<AiResponse>;
    analyzeKeywords(keywords: {
        keyword: string;
        intent?: string;
    }[]): Promise<AiResponse>;
    generateOutline(keyword: string, intent?: string, contextChunks?: RagChunk[]): Promise<AiResponse>;
    generateArticle(keyword: string, outline: Record<string, unknown>, contextChunks?: RagChunk[], provider?: string, model?: string, staged?: boolean): Promise<AiResponse>;
    regenerateStage(dto: {
        keyword: string;
        outline: Record<string, unknown>;
        stageKey: string;
        contextChunks?: RagChunk[];
        provider?: string;
        model?: string;
    }): Promise<AiResponse>;
    searchRag(projectId: number, query: string, topK?: number): Promise<AiResponse>;
    indexRag(projectId: number, urls: string[]): Promise<AiResponse>;
    indexRagText(projectId: number, sourceName: string, text: string): Promise<AiResponse>;
    listRag(projectId: number): Promise<AiResponse>;
    deleteRagSource(projectId: number, sourceUrl: string): Promise<AiResponse>;
    clearRagSources(projectId: number): Promise<AiResponse>;
    auditPage(dto: {
        html: string;
        url?: string;
        keyword?: string;
    }): Promise<AiResponse>;
    rewriteSuggestions(dto: {
        html: string;
        url?: string;
        keyword?: string;
    }): Promise<AiResponse>;
    enhanceGeo(dto: {
        html: string;
        url?: string;
        keyword?: string;
        provider?: string;
        model?: string;
    }): Promise<AiResponse>;
    analyzeCompetitor(dto: {
        html: string;
        url?: string;
        keyword?: string;
    }): Promise<AiResponse>;
    searchSerp(query: string, limit?: number): Promise<AiResponse>;
    competitorGap(dto: {
        ownHtml: string;
        ownUrl?: string;
        keyword?: string;
        competitors: Record<string, unknown>[];
    }): Promise<AiResponse>;
    private post;
    private call;
    private rotation;
    private get;
}
export {};
