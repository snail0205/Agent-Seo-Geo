import { Repository } from 'typeorm';
import { Project, ProjectMember, User } from '../../entities';
import type { AuthUser } from '../auth/auth.service';
export type ProjectRole = 'owner' | 'editor' | 'viewer';
export declare class ProjectAccessService {
    private readonly projects;
    private readonly members;
    private readonly users;
    constructor(projects: Repository<Project>, members: Repository<ProjectMember>, users: Repository<User>);
    private isGlobalAdmin;
    roleOf(user: AuthUser, projectId: number): Promise<ProjectRole | null>;
    canRead(user: AuthUser, projectId: number): Promise<boolean>;
    canWrite(user: AuthUser, projectId: number): Promise<boolean>;
    assertRead(user: AuthUser, projectId: number): Promise<void>;
    assertWrite(user: AuthUser, projectId: number): Promise<void>;
    assertManage(user: AuthUser, projectId: number): Promise<void>;
    visibleProjectIds(user: AuthUser): Promise<number[] | null>;
    listMembers(projectId: number): Promise<Array<{
        userId: number;
        account: string;
        displayName: string | null;
        role: ProjectRole;
        source: string;
    }>>;
    upsertMember(projectId: number, userId: number, role: ProjectRole): Promise<{
        userId: number;
        role: ProjectRole;
    }>;
    removeMember(projectId: number, userId: number): Promise<{
        userId: number;
        removed: boolean;
    }>;
    ensureOwnerMember(projectId: number, userId: number): Promise<void>;
}
