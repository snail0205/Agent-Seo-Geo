import { OnModuleDestroy } from '@nestjs/common';
export interface TaskEvent {
    taskId: number;
    status: string;
    stage: string | null;
    progress: number;
    message?: string | null;
    at: string;
}
type Listener = (event: TaskEvent) => void;
export declare class QueueService implements OnModuleDestroy {
    private readonly logger;
    private readonly url;
    private cmd;
    private readonly blocking;
    private sub;
    private readonly listeners;
    private subReady;
    private loggedDown;
    private client;
    private blockingClient;
    private attach;
    enqueue(taskId: number): Promise<number>;
    claim(workerId: string, timeoutSeconds?: number): Promise<number | null>;
    ack(workerId: string, taskId: number): Promise<void>;
    recoverOrphans(workerId: string): Promise<number[]>;
    reclaimStale(leaseMs: number, isStillQueued: (taskId: number) => Promise<boolean>): Promise<number[]>;
    heartbeat(workerId: string, note?: string): Promise<void>;
    publish(event: TaskEvent): Promise<void>;
    getState(taskId: number): Promise<TaskEvent | null>;
    subscribe(taskId: number, listener: Listener): Promise<() => void>;
    private ensureSubscriber;
    stats(): Promise<{
        pending: number;
        processing: number;
        workers: string[];
        replicas: Record<string, number>;
    }>;
    onModuleDestroy(): Promise<void>;
}
export {};
