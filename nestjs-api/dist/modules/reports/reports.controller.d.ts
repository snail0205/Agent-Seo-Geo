import { ReportsService } from './reports.service';
export declare class ReportsController {
    private readonly reports;
    constructor(reports: ReportsService);
    overview(projectId?: string, days?: string): Promise<import("./reports.service").ReportSummary>;
    export(projectId?: string, format?: string, days?: string): Promise<{
        filename: string;
        contentType: string;
        content: string;
    }>;
}
