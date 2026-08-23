import { Repository } from 'typeorm';
import { AiTask } from '../../entities';
export declare class TasksService {
    private readonly tasks;
    constructor(tasks: Repository<AiTask>);
    list(): Promise<AiTask[]>;
    findOne(id: number): Promise<AiTask>;
}
