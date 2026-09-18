import { OnModuleDestroy } from '@nestjs/common';
import { QueueService } from '../common/queue.service';
import { TaskProgressService } from '../common/task-progress.service';
import { ArticlesService } from '../modules/articles/articles.service';
import { KeywordsService } from '../modules/keywords/keywords.service';
export declare class WorkerService implements OnModuleDestroy {
    private readonly queue;
    private readonly progress;
    private readonly articles;
    private readonly keywords;
    private readonly logger;
    private readonly workerId;
    private readonly concurrency;
    private readonly maxAttempts;
    private readonly leaseMs;
    private readonly sweepMs;
    private running;
    private slots;
    private sweeper;
    constructor(queue: QueueService, progress: TaskProgressService, articles: ArticlesService, keywords: KeywordsService);
    start(): Promise<void>;
    stop(): Promise<void>;
    onModuleDestroy(): Promise<void>;
    private reclaim;
    private loop;
    private run;
    private dispatch;
}
