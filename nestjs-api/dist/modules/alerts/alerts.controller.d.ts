import { AlertsService } from './alerts.service';
export declare class AlertsController {
    private readonly alerts;
    constructor(alerts: AlertsService);
    list(projectId?: string): Promise<{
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
        alerts: import("./alerts.service").AlertItem[];
    }>;
}
