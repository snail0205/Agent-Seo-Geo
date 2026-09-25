import { Repository } from 'typeorm';
import { AiTask, Article, AuditReport, Backlink, Citation, Competitor } from '../../entities';
export declare class ResourceScopeService {
    private readonly articles;
    private readonly audits;
    private readonly backlinks;
    private readonly competitors;
    private readonly citations;
    private readonly tasks;
    constructor(articles: Repository<Article>, audits: Repository<AuditReport>, backlinks: Repository<Backlink>, competitors: Repository<Competitor>, citations: Repository<Citation>, tasks: Repository<AiTask>);
    static supports(resource: string): boolean;
    projectIdOf(resource: string, id: number): Promise<number | null>;
}
