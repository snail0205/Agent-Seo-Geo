import { SerpService } from './serp.service';
export declare class SerpSearchDto {
    query: string;
    limit?: number;
    project_id?: number;
}
export declare class SerpController {
    private readonly serp;
    constructor(serp: SerpService);
    search(dto: SerpSearchDto): Promise<import("./serp.service").SerpSearchResult>;
}
