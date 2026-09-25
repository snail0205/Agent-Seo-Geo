import { Repository } from 'typeorm';
import { Project } from '../../entities';
import type { AuthUser } from '../auth/auth.service';
import { ProjectAccessService } from './project-access.service';
export interface UpdateProjectInput {
    name?: string;
    domain?: string;
    language?: string;
}
export declare class ProjectsService {
    private readonly projects;
    private readonly access;
    constructor(projects: Repository<Project>, access: ProjectAccessService);
    list(user?: AuthUser): Promise<Project[]>;
    create(dto: {
        name: string;
        domain?: string;
        language?: string;
    }, user?: AuthUser): Promise<Project>;
    findById(id: number): Promise<Project>;
    update(id: number, dto: UpdateProjectInput, user?: AuthUser): Promise<Project>;
    remove(id: number, user?: AuthUser): Promise<{
        id: number;
    }>;
    findOrCreateDefault(name?: string): Promise<Project>;
}
