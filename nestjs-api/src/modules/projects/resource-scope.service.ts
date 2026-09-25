import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { AiTask, Article, AuditReport, Backlink, Citation, Competitor } from '../../entities'

/**
 * 由「资源 + 主键」反查所属项目。
 *
 * 为什么需要它:一批接口的 URL 里只有资源 id 而没有 project_id
 * (GET /api/articles/:id、PATCH /api/backlinks/:id、POST /api/tasks/:id/cancel …),
 * 守卫光看请求参数无法判断项目归属,这些接口此前只做了登录校验 —— 拿到 id 就能越权读写。
 * 这里集中做反查,守卫再按读写语义调用 ProjectAccessService。
 *
 * 找不到资源时返回 null:让它继续走到业务层去报 404,守卫不替代业务错误。
 */
@Injectable()
export class ResourceScopeService {
  constructor(
    @InjectRepository(Article) private readonly articles: Repository<Article>,
    @InjectRepository(AuditReport) private readonly audits: Repository<AuditReport>,
    @InjectRepository(Backlink) private readonly backlinks: Repository<Backlink>,
    @InjectRepository(Competitor) private readonly competitors: Repository<Competitor>,
    @InjectRepository(Citation) private readonly citations: Repository<Citation>,
    @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
  ) {}

  /** 该资源名是否支持反查(守卫据此决定是否对未知路径放行) */
  static supports(resource: string): boolean {
    return ['articles', 'audits', 'backlinks', 'competitors', 'citations', 'tasks'].includes(resource)
  }

  async projectIdOf(resource: string, id: number): Promise<number | null> {
    if (!Number.isFinite(id) || id <= 0) return null
    switch (resource) {
      case 'articles': {
        const row = await this.articles.findOne({ where: { id }, relations: { project: true } })
        return row?.project?.id ?? null
      }
      case 'audits': {
        const row = await this.audits.findOne({ where: { id }, relations: { project: true } })
        return row?.project?.id ?? null
      }
      case 'backlinks': {
        const row = await this.backlinks.findOne({ where: { id }, relations: { project: true } })
        return row?.project?.id ?? null
      }
      case 'competitors': {
        const row = await this.competitors.findOne({ where: { id }, relations: { project: true } })
        return row?.project?.id ?? null
      }
      case 'citations': {
        const row = await this.citations.findOne({ where: { id }, relations: { project: true } })
        return row?.project?.id ?? null
      }
      case 'tasks': {
        // ai_tasks 没有 project_id 列,归属记在 input_json 里(与 reports 的口径一致)
        const row = await this.tasks.findOne({ where: { id } })
        const pid = Number((row?.inputJson as Record<string, unknown> | null)?.project_id)
        return Number.isFinite(pid) && pid > 0 ? pid : null
      }
      default:
        return null
    }
  }
}
