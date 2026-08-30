import { ProjectsService } from './projects.service';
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
export declare class ProjectsController {
    private readonly projects;
    constructor(projects: ProjectsService);
    list(): Promise<import("../../entities").Project[]>;
    create(dto: CreateProjectDto): Promise<import("../../entities").Project>;
    update(id: number, dto: UpdateProjectDto): Promise<import("../../entities").Project>;
    remove(id: number): Promise<{
        id: number;
    }>;
}
