import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { AiTask, AuditReport } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { fetchPageHtml } from '../../common/page-fetch'
import { TaskProgressService } from '../../common/task-progress.service'
import { ProjectsService } from "../projects/projects.service";

export interface AuditIssue {
    type: string
    severity: 'high' | 'medium' | 'low'
    message: string
    suggestions: string
}

export interface RewriteSuggestion {
    category: string
    target: string
    issue: string
    current: string
    recommendation: string
    reason: string
}

export interface GeoCheck {
    label: string
    ok: boolean
    detail: string
}

export interface GeoReport {
    score: number
    checks: GeoCheck[]
}

const GEO_LABELS = [
    'answer_block',
    'list_structure',
    'table_structure',
    'faq_structure',
    'schema_jsonld',
]

const WEIGHTS: Record<string, number> = {
    h1: 15,
    hierarchy: 15,
    title: 15,
    description: 10,
    images: 15,
    schema: 15,
    keyword: 10,
    length: 5,
}
const PENALTY: Record<string, number> = { high: 8, medium: 4, low: 1 }

function categoryScores(issues: AuditIssue[]): Record<string, number> {
    const worst: Record<string, number> = {}
    for (const it of issues) {
      worst[it.type] = Math.max(worst[it.type] ?? 0, PENALTY[it.severity] ?? 1)
    }
    const scores: Record<string, number> = {}
    for (const [key, weight] of Object.entries(WEIGHTS)) {
      const deducted = worst[key] ? Math.min(weight, worst[key]) : 0
      scores[key] = Math.max(0, Math.min(100, Math.round(100 * (1 - deducted / weight))))
    }
    return scores
}

@Injectable()
  export class AuditsService {
    constructor(
      @InjectRepository(AuditReport) private readonly reports: Repository<AuditReport>,
      @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
      private readonly ai: AiClientService,
      private readonly projects: ProjectsService,
      // 进度写入必须走 TaskProgressService:直接 tasks.update() 只改库、不广播,
      // 异步任务的订阅者会永远停在"执行中"(PRD 4 要求进度可推送,不只是可查询)
      private readonly progress: TaskProgressService,
    ) {}

    list(projectId?: number) {
      const where = projectId ? { project: { id: projectId } } : {}
      return this.reports.find({
        where,
        order: { id: 'DESC' },
        take: 50,
        relations: { project: true },
      })
    }

    async findOne(id: number) {
      const report = await this.reports.findOne({ where: { id }, relations: { project: true } })
      if (!report) throw new NotFoundException('审计报告不存在')
      return report
    }

    async run(dto: { html?: string; url?: string; keyword?: string; project_id?: number; task_id?: number }) {
      const html = dto.html?.trim() || (dto.url ? await this.fetchHtml(dto.url) : '')
      if (!html) throw new BadRequestException('请提供 HTML 或可访问的 URL')

      const project = dto.project_id
        ? await this.projects.findById(dto.project_id)
        : await this.projects.findOrCreateDefault()

      // 异步入队时复用队列里已建好的任务行(PRD 4:长耗时任务统一异步化),
      // 同步调用才自建行。两种入口共用同一套落库与进度语义。
      const task = dto.task_id
        ? { id: dto.task_id }
        : await this.progress.createRunning({
            taskType: 'page_audit',
            stage: 'scanning',
            inputJson: { url: dto.url, keyword: dto.keyword, html_chars: html.length, project_id: project.id },
          })

      try {
        const start = Date.now()
        if (dto.url) await this.progress.stage(task.id, 'fetching', 20, `抓取页面:${dto.url}`)
        await this.progress.stage(task.id, 'scanning', 60, '结构扫描与规则评分')
        const res = await this.ai.auditPage({ html, url: dto.url, keyword: dto.keyword })
        const audit = (res.data ?? {}) as {
          score?: number
          issues?: AuditIssue[]
          suggestions?: string[]
          geo?: GeoReport | null
        }
        const issues = audit.issues ?? []
        const score = audit.score ?? 0
        const geo = audit.geo ?? null

        const row = await this.reports.save(
          this.reports.create({
            project,
            url: dto.url ?? null,
            auditType: 'page',
            // categoryScores 也一并存:异步执行时前端是"提交任务 → 回读报告"两段式,
            // 只存 issues 会让异步路径比同步路径少一块视图。
            resultJson: { issues, suggestions: audit.suggestions ?? [], geo, categoryScores: categoryScores(issues) },
            score,
            geoScore: geo?.score ?? null,
          }),
        )

        await this.progress.finish(
          task.id,
          {
            status: 'completed',
            stage: 'done',
            outputJson: { report_id: row.id, score, geo_score: geo?.score ?? null, issue_count: issues.length } as any,
            durationMs: Date.now() - start,
            traceId: res.trace_id ?? null,
            fallbackCount: res.data?.fallback_count ?? 0,
            finishedAt: new Date(),
          },
          `审计完成,得分 ${score}`,
        )

        return {
          taskId: task.id,
          reportId: row.id,
          url: dto.url ?? null,
          score,
          geo,
          categoryScores: categoryScores(issues),
          issues,
          suggestions: audit.suggestions ?? [],
          latencyMs: res.duration_ms ?? Date.now() - start,
        }
      } catch (e) {
        await this.progress.fail(task.id, e)
        throw e
      }
    }

    async rewrite(dto: { html?: string; url?: string; keyword?: string; project_id?: number; task_id?: number }) {
        const html = dto.html?.trim() || (dto.url ? await this.fetchHtml(dto.url) : '')
        if (!html) throw new BadRequestException('请提供 HTML 或可访问的 URL')

        const project = dto.project_id
          ? await this.projects.findById(dto.project_id)
          : await this.projects.findOrCreateDefault()

        const task = dto.task_id
          ? { id: dto.task_id }
          : await this.progress.createRunning({
              taskType: 'audit_rewrite',
              stage: 'llm_call',
              inputJson: { url: dto.url, keyword: dto.keyword, html_chars: html.length, project_id: project.id },
            })
      try {
        const start = Date.now()
        await this.progress.stage(task.id, 'llm_call', 40, '模型生成改写建议')
        const res = await this.ai.rewriteSuggestions({ html, url: dto.url, keyword: dto.keyword })
        const data = (res.data ?? {}) as {
          suggestions?: RewriteSuggestion[]
          model?: string | null
          provider?: string | null
          latency_ms?: number
          model_error?: string | null
          audit_score?: number | null
          issue_count?: number
        }
        const suggestions = data.suggestions ?? []

        await this.progress.finish(
          task.id,
          {
            status: 'completed',
            stage: 'done',
            outputJson: {
              suggestion_count: suggestions.length,
              audit_score: data.audit_score ?? null,
              model_error: data.model_error ?? null,
              // 同 page_audit:异步路径要靠回读任务拿到建议本身
              suggestions,
            } as any,
            durationMs: Date.now() - start,
            traceId: res.trace_id ?? null,
            fallbackCount: res.data?.fallback_count ?? 0,
            modelProvider: data.provider ?? null,
            modelName: data.model ?? null,
            finishedAt: new Date(),
          },
          `${suggestions.length} 条改写建议`,
        )

        return {
          taskId: task.id,
          suggestions,
          model: data.model ?? null,
          provider: data.provider ?? null,
          latencyMs: res.duration_ms ?? Date.now() - start,
          modelError: data.model_error ?? null,
          auditScore: data.audit_score ?? null,
          issueCount: data.issue_count ?? 0,
        }
      } catch (e) {
        await this.progress.fail(task.id, e)
        throw e
      }
    }

    async geoSummary(projectId?: number) {
      const where = projectId ? { project: { id: projectId } } : {}
      const reports = await this.reports.find({
        where,
        order: { id: 'DESC' },
        take: 200,
      })

      // 只统计带 geo 的报告(旧数据无 geo,不参与聚合,避免污染均值)
      const items: { report: AuditReport; geo: GeoReport }[] = []
      for (const r of reports) {
        const geo = (r.resultJson?.geo ?? null) as GeoReport | null
        if (geo && Array.isArray(geo.checks)) items.push({ report: r, geo })
      }

      const scores = items.map((i) => i.geo.score)

      const checks = GEO_LABELS.map((label) => {
        let total = 0
        let passed = 0
        for (const { geo } of items) {
          const c = geo.checks.find((x) => x.label === label)
          if (!c) continue
          total += 1
          if (c.ok) passed += 1
        }
        return { label, passed, total, rate: total ? Math.round((100 * passed) / total) : 0 }
      })
      const coverage = checks.length
        ? Math.round(checks.reduce((s, c) => s + c.rate, 0) / checks.length)
        : 0

      const days = 14
      const now = new Date()
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
      const buckets: { date: string; sum: number; count: number }[] = []
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
        buckets.push({ date: `${d.getMonth() + 1}/${d.getDate()}`, sum: 0, count: 0 })
      }
      for (const { report, geo } of items) {
        const d = new Date(report.createdAt)
        const day = new Date(d.getFullYear(), d.getMonth(), d.getDate())
        const idx = Math.round((today.getTime() - day.getTime()) / 86400000)
        if (idx >= 0 && idx < days) {
          const b = buckets[days - 1 - idx]
          b.sum += geo.score
          b.count += 1
        }
      }
      const trend = buckets.map((b) => ({
        date: b.date,
        avgScore: b.count ? Math.round(b.sum / b.count) : null,
        count: b.count,
      }))

      return {
        totalAudits: items.length,
        avgGeoScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0,
        best: scores.length ? Math.max(...scores) : null,
        worst: scores.length ? Math.min(...scores) : null,
        coverage,
        checks,
        trend,
        recent: items.slice(0, 10).map(({ report, geo }) => ({
          id: report.id,
          url: report.url,
          seoScore: report.score,
          geoScore: geo.score,
          checks: geo.checks,
          createdAt: report.createdAt,
        })),
      }
    }

private async fetchHtml(url: string): Promise<string> {
      try {
        return await fetchPageHtml(url)
      } catch (e) {
        throw new BadRequestException(e instanceof Error ? e.message : String(e))
      }
    }
  }
