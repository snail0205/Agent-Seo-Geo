import { TasksService } from './tasks.service';
export declare class TasksController {
    private readonly tasks;
    constructor(tasks: TasksService);
    list(): Promise<import("../../entities").AiTask[]>;
    findOne(id: number): Promise<import("../../entities").AiTask>;
}
