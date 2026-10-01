export declare class SecretKeyMissingError extends Error {
    constructor(message: string);
}
export declare function secretStorageMode(): 'encrypted' | 'plaintext';
export declare function secretKeySource(): string | null;
export declare function secretKeyMissingHint(): string;
export declare function encryptSecret(plain: string | null | undefined): string | null;
export declare function decryptSecret(stored: string | null | undefined): string | null;
export declare function isEncryptedSecret(stored: string | null | undefined): boolean;
export declare function describeSecret(stored: string | null | undefined): 'encrypted' | 'legacy-plaintext' | 'empty';
