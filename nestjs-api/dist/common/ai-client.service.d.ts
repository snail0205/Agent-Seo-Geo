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
export declare class AiClientService {
    private readonly baseUrl;
    private readonly token;
    expandKeywords(seed: string, count: number): Promise<AiResponse>;
    private post;
}
export {};
