import type { Request } from 'express';
import type { AuthUser } from '../auth/auth.service';
import { AuthService } from '../auth/auth.service';
import { ProjectAccessService, type ProjectRole } from './project-access.service';
import { ProjectsService } from './projects.service';
type AuthedRequest = Request & {
    user?: AuthUser;
};
export declare class CreateProjectDto {
    name: string;
    domain?: string;
    language?: string;
}
export declare class UpdateProjectDto {
    name?: string;
    domain?: string;
    language?: string;
}
export declare class AddMemberDto {
    user_id?: number;
    account?: string;
    role?: ProjectRole;
}
export declare class SetMemberRoleDto {
    role: ProjectRole;
}
export declare class ProjectsController {
    private readonly projects;
    private readonly access;
    private readonly auth;
    constructor(projects: ProjectsService, access: ProjectAccessService, auth: AuthService);
    list(req: AuthedRequest): Promise<import("../../entities").Project[]>;
    create(dto: CreateProjectDto, req: AuthedRequest): Promise<import("../../entities").Project>;
    update(id: number, dto: UpdateProjectDto, req: AuthedRequest): Promise<import("../../entities").Project>;
    remove(id: number, req: AuthedRequest): Promise<{
        id: number;
    }>;
    members(id: number, req: AuthedRequest): Promise<{
        userId: number;
        account: string;
        displayName: string | null;
        role: ProjectRole;
        source: string;
    }[]>;
    addMember(id: number, dto: AddMemberDto, req: AuthedRequest): Promise<{
        userId: number;
        role: ProjectRole;
    }>;
    setMemberRole(id: number, userId: number, dto: SetMemberRoleDto, req: AuthedRequest): Promise<{
        userId: number;
        role: ProjectRole;
    }>;
    removeMember(id: number, userId: number, req: AuthedRequest): Promise<{
        userId: number;
        removed: boolean;
    }>;
}
export {};
