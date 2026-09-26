export declare const LOW_CONFIDENCE_THRESHOLD = 60;
export interface TrustReason {
    code: string;
    detail: string;
    penalty: number;
}
export interface TrustInput {
    ragRequested: boolean;
    ragChunks: number | null;
    stageCount?: number;
    degradedStages?: string[];
    fallbackCount?: number;
}
export interface TrustResult {
    confidence: number;
    lowConfidence: boolean;
    reasons: TrustReason[];
}
export declare function scoreTrust(input: TrustInput): TrustResult;
export declare const AI_DISCLOSURE_MODES: readonly ["none", "meta", "jsonld", "visible"];
export type AiDisclosureMode = (typeof AI_DISCLOSURE_MODES)[number];
export declare const AI_DISCLOSURE_LABELS: Record<AiDisclosureMode, string>;
export declare const DEFAULT_AI_DISCLOSURE: AiDisclosureMode;
export declare function isAiDisclosureMode(value: unknown): value is AiDisclosureMode;
export declare function normalizeAiDisclosure(value: unknown, fallback?: AiDisclosureMode): AiDisclosureMode;
export interface DisclosureContext {
    generatedAt?: Date | string | null;
    confidence?: number | null;
    lowConfidence?: boolean;
    agentName?: string;
}
export interface DisclosureResult {
    html: string;
    applied: AiDisclosureMode;
    markers: string[];
    alreadyMarked: boolean;
}
export declare function injectAiDisclosure(html: string, mode: AiDisclosureMode, ctx?: DisclosureContext): DisclosureResult;
