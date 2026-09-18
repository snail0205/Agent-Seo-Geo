import { Repository } from 'typeorm';
import { AiTask } from '../../entities';
import { AiClientService } from '../../common/ai-client.service';
import { TaskProgressService } from '../../common/task-progress.service';
import { ProjectsService } from '../projects/projects.service';
export interface SerpResult {
    position: number;
    title: string;
    url: string;
    snippet: string;
    engine: string;
}
export interface SerpSearchResult {
    taskId: number;
    query: string;
    projectId: number;
    status: string;
    message: string | null;
    count: number;
    results: SerpResult[];
    suggestions: string[];
    answers: string[];
    terms: string[];
    durationMs: number;
}
export declare class SerpService {
    private readonly tasks;
    private readonly ai;
    private readonly projects;
    private readonly progress;
    constructor(tasks: Repository<AiTask>, ai: AiClientService, projects: ProjectsService, progress: TaskProgressService);
    search(query: string, limit: number, projectId?: number, taskId?: number): Promise<SerpSearchResult>;
}
