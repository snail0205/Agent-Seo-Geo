import { Repository } from 'typeorm';
import { AiTask, Article, CmsSite, ModelConfig } from '../../entities';
import { QueueService } from '../../common/queue.service';
export type AlertLevel = 'critical' | 'warning' | 'info';
export interface AlertItem {
    code: string;
    level: AlertLevel;
    title: string;
    detail: string;
    scope: 'global' | 'project';
    metric?: number | string | null;
    threshold?: number | string | null;
    action?: string;
    informational?: boolean;
}
export declare class AlertsService {
    private readonly tasks;
    private readonly articles;
    private readonly modelConfigs;
    private readonly cmsSites;
    private readonly queue;
    private readonly logger;
    constructor(tasks: Repository<AiTask>, articles: Repository<Article>, modelConfigs: Repository<ModelConfig>, cmsSites: Repository<CmsSite>, queue: QueueService);
    list(projectId?: number): Promise<{
        generatedAt: string;
        level: string;
        projectId: number | null;
        counts: {
            critical: number;
            warning: number;
            info: number;
        };
        total: number;
        thresholds: {
            failureRatePct: number;
            failureRateMinSamples: number;
            queueBacklog: number;
            lowConfidence: number;
        };
        alerts: AlertItem[];
    }>;
    private collect;
    private secretAlerts;
    private aiServiceAlerts;
    private probeHealth;
    private queueAlerts;
    private taskAlerts;
    private projectAlerts;
}
