import type { Request, Response } from 'express';
import { AuthService, AuthUser } from './auth.service';
declare class LoginDto {
    email: string;
    password: string;
}
declare class SetupDto {
    email: string;
    password: string;
    display_name?: string;
}
declare class CreateUserDto extends SetupDto {
    role?: string;
}
declare class UpdateUserDto {
    role?: string;
    isActive?: boolean;
    displayName?: string;
    password?: string;
}
type AuthedRequest = Request & {
    user?: AuthUser;
    sessionToken?: string | null;
};
export declare class AuthController {
    private readonly auth;
    constructor(auth: AuthService);
    status(): Promise<{
        setupRequired: boolean;
        devBypass: boolean;
    }>;
    setup(dto: SetupDto, req: Request, res: Response): Promise<{
        user: import("./auth.service").PublicUser;
        expiresAt: Date;
    }>;
    login(dto: LoginDto, req: Request, res: Response): Promise<{
        user: import("./auth.service").PublicUser;
        expiresAt: Date;
    }>;
    logout(req: AuthedRequest, res: Response): Promise<{
        devBypass: boolean;
        revoked: boolean;
    }>;
    logoutAll(req: AuthedRequest): Promise<{
        revoked: number;
    } | {
        revoked: number;
        devBypass: boolean;
    }>;
    me(req: AuthedRequest): {
        user: any;
        authenticated: boolean;
        devBypass: boolean;
    };
    sessions(req: AuthedRequest): never[] | Promise<Pick<import("../../entities").Session, "id" | "createdAt" | "lastSeenAt" | "expiresAt" | "ip" | "userAgent">[]>;
    listUsers(): Promise<import("./auth.service").PublicUser[]>;
    createUser(dto: CreateUserDto): Promise<import("./auth.service").PublicUser>;
    updateUser(id: number, dto: UpdateUserDto, req: AuthedRequest): Promise<import("./auth.service").PublicUser>;
    private setCookie;
}
export {};
