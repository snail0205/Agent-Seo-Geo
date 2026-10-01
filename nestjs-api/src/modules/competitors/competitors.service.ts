import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { AiTask, Competitor } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { TaskProgressService } from '../../common/task-progress.service'
import { fetchPageHtml } from '../../common/page-fetch'
import { ProjectsService } from '../projects/projects.service'

export interface CreateCompetitorInput {
  url: string
  label?: string
  project_id?: number
}

export interface CompetitorMetrics {
  url?: string | null
  title?: string
  title_length?: number
  description?: string
  word_count?: number
  h2_count?: number
  headings?: Record<string, string[]>
  heading_counts?: Record<string, number>
  images?: { total: number; missing_alt: number }
  lists?: { ul: number; ol: number; li: number }
  tables?: number
  has_faq?: boolean
  schema_types?: string[]
  links?: { internal: number; external: number }
  keywords?: Array<{ term: string; count: number }>
  seo_score?: number
  geo_score?: number
  seo_issues?: Array<{ type: string; severity: string; message: string }>
}

@Injectable()
export class CompetitorsService {
  constructor(
    @InjectRepository(Competitor) private readonly competitors: Repository<Competitor>,
    @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
    private readonly ai: AiClientService,
    private readonly projects: ProjectsService,
    private readonly progress: TaskProgressService,
  ) {}

  async list(projectId?: number) {
    const project = projectId
      ? await this.projects.findById(projectId)
      : await this.projects.findOrCreateDefault()
    const rows = await this.competitors.find({
      where: { project: { id: project.id } },
      order: { id: 'DESC' },
      take: 200,
    })
    return rows.map((r) => this.toClient(r))
  }

  async stats(projectId?: number) {
    const rows = await this.list(projectId)
    const analyzed = rows.filter((r) => r.status === 'analyzed')
    const avg = (pick: (r: (typeof rows)[number]) => number | null) => {
      const vals = analyzed.map(pick).filter((v): v is number => typeof v === 'number')
      return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : 0
    }
    return {
      total: rows.length,
      analyzed: analyzed.length,
      pending: rows.filter((r) => r.status === 'pending').length,
      failed: rows.filter((r) => r.status === 'failed').length,
      avgWordCount: avg((r) => r.wordCount),
      avgSeoScore: avg((r) => r.seoScore),
      avgGeoScore: avg((r) => r.geoScore),
      withTable: analyzed.filter((r) => r.tables > 0).length,
      withFaq: analyzed.filter((r) => r.hasFaq).length,
    }
  }

  async create(dto: CreateCompetitorInput) {
    const project = dto.project_id
      ? await this.projects.findById(dto.project_id)
      : await this.projects.findOrCreateDefault()

    let parsed: URL
    try {
      parsed = new URL(dto.url)
    } catch {
      throw new BadRequestException('竞品 URL 无效')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new BadRequestException('仅支持 http/https 竞品 URL')
    }

    const existing = await this.competitors.findOne({
      where: { project: { id: project.id }, url: dto.url },
    })
    if (existing) throw new BadRequestException('该项目下已存在同一竞品 URL')

    const row = await this.competitors.save(
      this.competitors.create({
        project,
        url: dto.url,
        domain: parsed.hostname,
        label: dto.label ?? null,
        status: 'pending',
      }),
    )
    return this.toClient(row)
  }

  /**
   * 供异步入队解析任务归属。ai_tasks 没有 project_id 列,项目隔离完全依赖
   * input_json.project_id —— 入队时拿不到项目,任务在项目维度的任务中心里就是隐形的,
   * 成员点开详情还会被 ProjectScopeGuard 判 403。这里按行权威反查,不信任客户端传值。
   */
  async projectIdOf(id: number): Promise<number> {
    const row = await this.competitors.findOne({ where: { id }, relations: { project: true } })
    if (!row) throw new NotFoundException('竞品不存在')
    return row.project.id
  }

  /** 抓取竞品页面并提取结构指标。失败时把错误写回该行,便于在列表里直接看到。 */
  async analyze(id: number, keyword?: string, taskId?: number) {
    const row = await this.competitors.findOne({ where: { id }, relations: { project: true } })
    if (!row) throw new NotFoundException('竞品不存在')

    const task = taskId
      ? { id: taskId }
      : await this.progress.createRunning({
          taskType: 'competitor_analyze',
          stage: 'fetching',
          inputJson: { competitor_id: row.id, url: row.url, keyword, project_id: row.project.id },
        })

    const start = Date.now()
    try {
      await this.progress.stage(task.id, 'fetching', 20, `抓取竞品页面:${row.url}`)
      const html = await fetchPageHtml(row.url)
      await this.progress.stage(task.id, 'analyze', 60, '提取结构指标')
      const res = await this.ai.analyzeCompetitor({ html, url: row.url, keyword })
      const metrics = (res.data ?? {}) as CompetitorMetrics

      row.status = 'analyzed'
      row.seoScore = metrics.seo_score ?? null
      row.geoScore = metrics.geo_score ?? null
      row.wordCount = metrics.word_count ?? null
      row.h2Count = metrics.h2_count ?? null
      row.resultJson = metrics as Record<string, unknown>
      row.errorMessage = null
      row.lastAnalyzedAt = new Date()
      await this.competitors.save(row)

      await this.progress.finish(task.id, {
        status: 'completed',
        stage: 'done',
        outputJson: {
          competitor_id: row.id,
          seo_score: row.seoScore,
          geo_score: row.geoScore,
          word_count: row.wordCount,
          h2_count: row.h2Count,
        } as any,
        durationMs: Date.now() - start,
        traceId: res.trace_id ?? null,
        fallbackCount: res.data?.fallback_count ?? 0,
        finishedAt: new Date(),
      })

      return { ...this.toClient(row), taskId: task.id }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      row.status = 'failed'
      row.errorMessage = message
      row.lastAnalyzedAt = new Date()
      await this.competitors.save(row)

      await this.progress.fail(task.id, message, { durationMs: Date.now() - start })
      throw new BadRequestException(message)
    }
  }

  async analyzeAll(projectId?: number, ids?: number[], keyword?: string, taskId?: number) {
    const project = projectId
      ? await this.projects.findById(projectId)
      : await this.projects.findOrCreateDefault()

    const qb = this.competitors
      .createQueryBuilder('c')
      .where('c.project_id = :pid', { pid: project.id })
    if (ids && ids.length > 0) qb.andWhere('c.id IN (:...ids)', { ids })
    const rows = await qb.orderBy('c.id', 'ASC').getMany()

    // 批量分析此前没有自己的任务行,"跑了几分钟但任务中心什么都看不到"。
    // 现在建一条 competitor_analyze_all 作为父任务,逐条推进度(子任务仍由 analyze 各自记录)。
    const task = taskId
      ? { id: taskId }
      : await this.progress.createRunning({
          taskType: 'competitor_analyze_all',
          stage: 'analyze',
          inputJson: { project_id: project.id, ids: ids ?? null, keyword: keyword ?? null, count: rows.length },
        })

    const started = Date.now()
    try {
      await this.progress.stage(task.id, 'analyze', 5, `准备分析 ${rows.length} 个竞品`)
      const results: Array<{ id: number; ok: boolean; error?: string }> = []
      for (const [index, row] of rows.entries()) {
        const label = row.domain ?? row.url
        await this.progress.stage(
          task.id,
          'analyze',
          Math.round(5 + (85 * index) / Math.max(1, rows.length)),
          `竞品 ${index + 1}/${rows.length}:${label}`,
        )
        try {
          await this.analyze(row.id, keyword)
          results.push({ id: row.id, ok: true })
        } catch (e) {
          results.push({ id: row.id, ok: false, error: e instanceof Error ? e.message : String(e) })
        }
      }
      const payload = {
        total: rows.length,
        succeeded: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok).length,
        results,
      }
      await this.progress.finish(
        task.id,
        {
          status: 'completed',
          stage: 'done',
          outputJson: payload as any,
          durationMs: Date.now() - started,
        },
        `完成 ${payload.succeeded}/${payload.total}(失败 ${payload.failed})`,
      )
      return payload
    } catch (e) {
      await this.progress.fail(task.id, e)
      throw e
    }
  }

  /** 自有页面 vs 竞品的内容缺口分析。竞品需先分析过(否则没有结构指标可对比)。 */
  async gap(dto: {
    url?: string
    html?: string
    keyword?: string
    competitor_ids?: number[]
    project_id?: number
    task_id?: number
  }) {
    const project = dto.project_id
      ? await this.projects.findById(dto.project_id)
      : await this.projects.findOrCreateDefault()

    const qb = this.competitors
      .createQueryBuilder('c')
      .where('c.project_id = :pid', { pid: project.id })
      .andWhere('c.status = :status', { status: 'analyzed' })
    if (dto.competitor_ids && dto.competitor_ids.length > 0) {
      qb.andWhere('c.id IN (:...ids)', { ids: dto.competitor_ids })
    }
    const rows = await qb.orderBy('c.id', 'DESC').take(10).getMany()
    if (rows.length === 0) {
      throw new BadRequestException('没有可用于对比的竞品,请先添加并完成竞品分析')
    }

    const ownHtml = dto.html?.trim() || (dto.url ? await this.fetchOwn(dto.url) : '')
    if (!ownHtml) throw new BadRequestException('请提供自有页面的 URL 或 HTML')

    const task = dto.task_id
      ? { id: dto.task_id }
      : await this.progress.createRunning({
          taskType: 'competitor_gap',
          stage: 'llm_call',
          inputJson: {
            url: dto.url,
            keyword: dto.keyword,
            competitor_count: rows.length,
            html_chars: ownHtml.length,
            project_id: project.id,
          },
        })

    const start = Date.now()
    try {
      await this.progress.stage(task.id, 'llm_call', 40, `与 ${rows.length} 个竞品做内容缺口对比`)
      const res = await this.ai.competitorGap({
        ownHtml,
        ownUrl: dto.url,
        keyword: dto.keyword,
        competitors: rows.map((r) => ({
          ...(r.resultJson ?? {}),
          domain: r.domain,
          url: r.url,
        })),
      })
      const data = (res.data ?? {}) as {
        comparison?: unknown[]
        uncoveredHeadings?: unknown[]
        gaps?: unknown[]
        outlineAdditions?: unknown[]
        recommendations?: unknown[]
        own?: Record<string, unknown>
        model?: string | null
        provider?: string | null
        latency_ms?: number
        model_error?: string | null
      }

      await this.progress.finish(task.id, {
        status: 'completed',
        stage: 'done',
        outputJson: {
          competitor_count: rows.length,
          gap_count: data.gaps?.length ?? 0,
          model_error: data.model_error ?? null,
          // 异步执行时前端拿不到同步响应,只能回读任务 —— 所以完整结果必须落进
          // output_json,否则"异步跑完了但看不到内容"。
          result: {
            keyword: dto.keyword ?? null,
            own_url: dto.url ?? null,
            own: data.own ?? null,
            rivals: rows.map((r) => ({ id: r.id, url: r.url, domain: r.domain, label: r.label })),
            comparison: data.comparison ?? [],
            uncovered_headings: data.uncoveredHeadings ?? [],
            gaps: data.gaps ?? [],
            outline_additions: data.outlineAdditions ?? [],
            recommendations: data.recommendations ?? [],
            model_error: data.model_error ?? null,
          },
        } as any,
        durationMs: Date.now() - start,
        traceId: res.trace_id ?? null,
        fallbackCount: res.data?.fallback_count ?? 0,
        modelProvider: data.provider ?? null,
        modelName: data.model ?? null,
        finishedAt: new Date(),
      })

      return {
        taskId: task.id,
        keyword: dto.keyword ?? null,
        ownUrl: dto.url ?? null,
        own: data.own ?? null,
        rivalCount: rows.length,
        rivals: rows.map((r) => ({ id: r.id, url: r.url, domain: r.domain, label: r.label })),
        comparison: data.comparison ?? [],
        uncoveredHeadings: data.uncoveredHeadings ?? [],
        gaps: data.gaps ?? [],
        outlineAdditions: data.outlineAdditions ?? [],
        recommendations: data.recommendations ?? [],
        model: data.model ?? null,
        provider: data.provider ?? null,
        latencyMs: res.duration_ms ?? Date.now() - start,
        modelError: data.model_error ?? null,
      }
    } catch (e) {
      await this.progress.fail(task.id, e)
      throw e
    }
  }

  async remove(id: number) {
    const row = await this.competitors.findOne({ where: { id } })
    if (!row) throw new NotFoundException('竞品不存在')
    await this.competitors.remove(row)
    return { id }
  }

  private async fetchOwn(url: string): Promise<string> {
    try {
      return await fetchPageHtml(url)
    } catch (e) {
      throw new BadRequestException(e instanceof Error ? e.message : String(e))
    }
  }

  private toClient(r: Competitor) {
    const metrics = (r.resultJson ?? {}) as CompetitorMetrics
    return {
      id: r.id,
      url: r.url,
      domain: r.domain,
      label: r.label,
      status: r.status,
      seoScore: r.seoScore,
      geoScore: r.geoScore,
      wordCount: r.wordCount,
      h2Count: r.h2Count,
      tables: metrics.tables ?? 0,
      hasFaq: metrics.has_faq ?? false,
      lists: metrics.lists ?? { ul: 0, ol: 0, li: 0 },
      images: metrics.images ?? { total: 0, missing_alt: 0 },
      schemaTypes: metrics.schema_types ?? [],
      title: metrics.title ?? null,
      keywords: metrics.keywords ?? [],
      errorMessage: r.errorMessage,
      lastAnalyzedAt: r.lastAnalyzedAt,
      createdAt: r.createdAt,
    }
  }
}
