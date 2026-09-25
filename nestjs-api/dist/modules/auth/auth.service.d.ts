import { OnModuleInit } from '@nestjs/common';
import { Repository } from 'typeorm';
import { Session, User } from '../../entities';
export interface AuthUser {
    id: number;
    email: string;
    role: string;
    displayName: string | null;
    devBypass?: boolean;
}
export interface PublicUser {
    id: number;
    email: string;
    displayName: string | null;
    role: string;
    isActive: boolean;
    lastLoginAt: Date | null;
    createdAt: Date;
}
export declare function sessionCookieName(): string;
export declare class AuthService implements OnModuleInit {
    private readonly users;
    private readonly sessions;
    private readonly logger;
    constructor(users: Repository<User>, sessions: Repository<Session>);
    private get sessionTtlMs();
    onModuleInit(): Promise<void>;
    private readonly loginFailures;
    private static readonly FAIL_WINDOW_MS;
    private static readonly FAIL_LIMIT;
    private assertNotThrottled;
    private recordLoginFailure;
    hashPassword(password: string): string;
    verifyPassword(password: string, stored: string): boolean;
    private hashToken;
    login(input: {
        email: string;
        password: string;
        ip?: string | null;
        userAgent?: string | null;
    }): Promise<{
        token: string;
        expiresAt: Date;
        user: PublicUser;
    }>;
    resolveSession(token: string): Promise<AuthUser | null>;
    logout(token: string | null): Promise<{
        revoked: boolean;
    }>;
    logoutAll(userId: number): Promise<{
        revoked: number;
    }>;
    activeSessions(userId: number): Promise<Array<Pick<Session, 'id' | 'createdAt' | 'lastSeenAt' | 'expiresAt' | 'ip' | 'userAgent'>>>;
    setupRequired(): Promise<boolean>;
    setup(input: {
        email: string;
        password: string;
        display_name?: string;
    }): Promise<PublicUser>;
    createUser(input: {
        email: string;
        password: string;
        role?: string;
        displayName?: string;
    }): Promise<PublicUser>;
    listUsers(): Promise<PublicUser[]>;
    findByAccount(account: string): Promise<PublicUser | null>;
    updateUser(id: number, patch: {
        role?: string;
        isActive?: boolean;
        displayName?: string;
        password?: string;
    }, actor: AuthUser): Promise<PublicUser>;
    private assertPasswordStrength;
    toPublic(user: User): PublicUser;
}
