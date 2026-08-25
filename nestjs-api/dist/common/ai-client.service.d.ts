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
    private readonly baseUrl;
    private readonly token;
    expandKeywords(seed: string, count: number): Promise<AiResponse>;
    analyzeKeywords(keywords: {
        keyword: string;
        intent?: string;
    }[]): Promise<AiResponse>;
    generateOutline(keyword: string, intent?: string, contextChunks?: RagChunk[]): Promise<AiResponse>;
    generateArticle(keyword: string, outline: Record<string, unknown>, contextChunks?: RagChunk[]): Promise<AiResponse>;
    searchRag(projectId: number, query: string, topK?: number): Promise<AiResponse>;
    auditPage(dto: {
        html: string;
        url?: string;
        keyword?: string;
    }): Promise<AiResponse>;
    private post;
}
export {};
