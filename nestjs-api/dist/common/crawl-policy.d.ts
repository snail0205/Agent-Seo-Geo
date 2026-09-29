export declare class CrawlDeniedError extends Error {
    readonly code = "crawl_denied";
    constructor(message: string);
}
export interface CrawlDecision {
    allowed: boolean;
    reason: string;
    source: 'robots' | 'unavailable' | 'disabled';
    crawlDelayMs: number | null;
}
export declare function crawlUserAgent(): string;
export declare function parseRobots(text: string, userAgent: string): {
    allow: string[];
    disallow: string[];
    crawlDelayMs: number | null;
};
export declare function robotsAllowsPath(pathWithQuery: string, rules: {
    allow: string[];
    disallow: string[];
}): boolean;
export declare function clearCrawlCache(): void;
export declare function checkCrawlAllowed(url: string): Promise<CrawlDecision>;
export declare function crawlFetch(url: string, init?: RequestInit, timeoutMs?: number): Promise<Response>;
