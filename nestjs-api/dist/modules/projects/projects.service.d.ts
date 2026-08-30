import { Repository } from 'typeorm';
import { Project } from '../../entities';
export interface UpdateProjectInput {
    name?: string;
    domain?: string;
    language?: string;
}
export declare class ProjectsService {
    private readonly projects;
    constructor(projects: Repository<Project>);
    list(): Promise<Project[]>;
    create(dto: {
        name: string;
        domain?: string;
        language?: string;
    }): Promise<Project>;
    findById(id: number): Promise<Project>;
    update(id: number, dto: UpdateProjectInput): Promise<Project>;
    remove(id: number): Promise<{
        id: number;
    }>;
    findOrCreateDefault(name?: string): Promise<Project>;
}
