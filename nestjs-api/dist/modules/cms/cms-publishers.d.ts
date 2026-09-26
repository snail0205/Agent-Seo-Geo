export interface CmsSiteConfig {
    id: number;
    kind: string;
    baseUrl: string | null;
    username: string | null;
    secret: string | null;
    defaultStatus: string;
    aiDisclosure: string;
}
export interface PublishInput {
    articleId: number;
    title: string;
    html: string;
    slug: string;
    status: 'draft' | 'publish';
    excerpt?: string | null;
    ai?: {
        generated: boolean;
        disclosure: string;
        confidence: number | null;
        lowConfidence: boolean;
    } | null;
}
export interface PublishOutcome {
    remoteId: string | null;
    remoteUrl: string | null;
    detail?: unknown;
}
export interface TestOutcome {
    ok: boolean;
    message: string;
    detail?: unknown;
}
export interface Publisher {
    publish(site: CmsSiteConfig, input: PublishInput): Promise<PublishOutcome>;
    test(site: CmsSiteConfig): Promise<TestOutcome>;
}
export declare const wordpressPublisher: Publisher;
export declare const webhookPublisher: Publisher;
export declare const internalPublisher: Publisher;
export declare const PUBLISHER_KINDS: readonly ["internal", "wordpress", "webhook"];
export type PublisherKind = (typeof PUBLISHER_KINDS)[number];
export declare function publisherFor(kind: string): Publisher;
