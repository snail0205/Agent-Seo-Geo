export declare function secretStorageMode(): 'encrypted' | 'plaintext';
export declare function encryptSecret(plain: string | null | undefined): string | null;
export declare function decryptSecret(stored: string | null | undefined): string | null;
