import { MessageEvent } from '@nestjs/common';
import { Observable } from 'rxjs';
import { TasksService } from './tasks.service';
export declare class EnqueueTaskDto {
    task_type: string;
    payload?: Record<string, unknown>;
    project_id?: number;
}
export declare class TasksController {
    private readonly tasks;
    constructor(tasks: TasksService);
    list(status?: string, projectId?: string, limit?: string): Promise<{
        id: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        stage: string | null;
        progress: number;
        stages: {
            stage: string;
            at: string;
            progress: number;
            durationMs: number | null;
        }[];
        attempts: number;
        inputJson: Record<string, unknown> | null;
        outputJson: Record<string, unknown> | null;
        errorMessage: string | null;
        traceId: string | null;
        modelProvider: string | null;
        modelName: string | null;
        durationMs: number | null;
        fallbackCount: number;
        createdAt: Date;
        updatedAt: Date | null;
        startedAt: Date | null;
        finishedAt: Date | null;
        articleId: number | null;
        review: {
            articleId: number;
            endpoint: string;
            actions: {
                action: string;
                label: string;
                requiresNote: boolean;
            }[];
        } | null;
    }[]>;
    stats(): Promise<{
        tasks: {
            queued: number;
            running: number;
            failed24h: number;
            done24h: number;
        };
        errorRate24h: number;
        queue: {
            pending: number;
            processing: number;
            workers: string[];
            replicas: Record<string, number>;
        } | null;
        queueError: string | null;
        supportedTypes: {
            type: "article_generate" | "outline_generate" | "article_outline_regen" | "article_stage_regen" | "article_pick" | "article_compare" | "geo_enhance" | "keyword_expand" | "keyword_analyze" | "serp_search" | "rag_index" | "page_audit" | "audit_rewrite" | "competitor_analyze" | "competitor_analyze_all" | "competitor_gap" | "backlink_check";
            label: string;
        }[];
    }>;
    enqueue(dto: EnqueueTaskDto): Promise<{
        taskId: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        queuePosition: number;
        streamUrl: string;
    }>;
    cancel(id: number): Promise<{
        taskId: number;
        canceled: boolean;
        status: string;
        message: string;
    }>;
    stream(id: number): Observable<MessageEvent>;
    findOne(id: number): Promise<{
        id: number;
        taskType: string;
        taskTypeLabel: string;
        status: string;
        stage: string | null;
        progress: number;
        stages: {
            stage: string;
            at: string;
            progress: number;
            durationMs: number | null;
        }[];
        attempts: number;
        inputJson: Record<string, unknown> | null;
        outputJson: Record<string, unknown> | null;
        errorMessage: string | null;
        traceId: string | null;
        modelProvider: string | null;
        modelName: string | null;
        durationMs: number | null;
        fallbackCount: number;
        createdAt: Date;
        updatedAt: Date | null;
        startedAt: Date | null;
        finishedAt: Date | null;
        articleId: number | null;
        review: {
            articleId: number;
            endpoint: string;
            actions: {
                action: string;
                label: string;
                requiresNote: boolean;
            }[];
        } | null;
    }>;
}
