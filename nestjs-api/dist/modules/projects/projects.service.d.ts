import { Repository } from 'typeorm';
import { Project } from '../../entities';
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
    findOrCreateDefault(name?: string): Promise<Project>;
}
