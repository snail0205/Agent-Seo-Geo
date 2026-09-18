import { Repository } from 'typeorm';
import { AiTask } from '../entities';
import { QueueService } from './queue.service';
export declare const TERMINAL_STATUSES: string[];
export interface StageSnapshot {
    stage: string;
    at: string;
    progress: number;
    durationMs: number | null;
}
export declare class TaskProgressService {
    private readonly tasks;
    private readonly queue;
    private readonly logger;
    constructor(tasks: Repository<AiTask>, queue: QueueService);
    createQueued(input: {
        taskType: string;
        inputJson?: Record<string, unknown> | null;
        projectId?: number;
    }): Promise<AiTask>;
    createRunning(input: {
        taskType: string;
        stage?: string | null;
        inputJson?: Record<string, unknown> | null;
    }): Promise<AiTask>;
    begin(taskId: number, stage: string, message?: string): Promise<void>;
    stage(taskId: number, stage: string, progress: number, message?: string): Promise<void>;
    finish(taskId: number, patch: Partial<AiTask> & {
        status: string;
    }, message?: string): Promise<void>;
    fail(taskId: number, error: unknown, patch?: Partial<AiTask>): Promise<void>;
    cancel(taskId: number): Promise<boolean>;
    isStillQueued(taskId: number): Promise<boolean>;
    load(taskId: number): Promise<AiTask | null>;
    snapshot(taskId: number): Promise<TaskEventLike | null>;
    private appendStage;
    private emit;
}
interface TaskEventLike {
    taskId: number;
    status: string;
    stage: string | null;
    progress: number;
    message: string | null;
    at: string;
}
export {};
