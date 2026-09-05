import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { AiTask, AuditReport } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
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

    async run(dto: { html?: string; url?: string; keyword?: string; project_id?: number }) {
      const html = dto.html?.trim() || (dto.url ? await this.fetchHtml(dto.url) : '')
      if (!html) throw new BadRequestException('请提供 HTML 或可访问的 URL')

      const project = dto.project_id
        ? await this.projects.findById(dto.project_id)
        : await this.projects.findOrCreateDefault()

      const task = await this.tasks.save(
        this.tasks.create({
          taskType: 'page_audit',
          status: 'running',
          stage: 'scanning',
          inputJson: { url: dto.url, keyword: dto.keyword, html_chars: html.length, project_id: project.id },
          startedAt: new Date(),
        }),
      )

      try {
        const start = Date.now()
        const res = await this.ai.auditPage({ html, url: dto.url, keyword: dto.keyword })
        const audit = (res.data ?? {}) as { score?: number; issues?: AuditIssue[]; suggestions?: string[] }
        const issues = audit.issues ?? []
        const score = audit.score ?? 0

        const row = await this.reports.save(
          this.reports.create({
            project,
            url: dto.url ?? null,
            auditType: 'page',
            resultJson: { issues, suggestions: audit.suggestions ?? [] },
            score,
          }),
        )

        await this.tasks.update(task.id, {
          status: 'completed',
          stage: 'done',
          outputJson: { report_id: row.id, score, issue_count: issues.length },
          durationMs: Date.now() - start,
          traceId: res.trace_id ?? null,
          fallbackCount: res.data?.fallback_count ?? 0,
          finishedAt: new Date(),
        })

        return {
          taskId: task.id,
          reportId: row.id,
          url: dto.url ?? null,
          score,
          categoryScores: categoryScores(issues),
          issues,
          suggestions: audit.suggestions ?? [],
          latencyMs: res.duration_ms ?? Date.now() - start,
        }
      } catch (e) {
        await this.tasks.update(task.id, {
          status: 'failed',
          stage: null,
          errorMessage: e instanceof Error ? e.message : String(e),
          finishedAt: new Date(),
        })
        throw e
      }
    }

    async rewrite(dto: { html?: string; url?: string; keyword?: string }) {
      const html = dto.html?.trim() || (dto.url ? await this.fetchHtml(dto.url) : '')
      if (!html) throw new BadRequestException('请提供 HTML 或可访问的 URL')

      const task = await this.tasks.save(
        this.tasks.create({
          taskType: 'audit_rewrite',
          status: 'running',
          stage: 'llm_call',
          inputJson: { url: dto.url, keyword: dto.keyword, html_chars: html.length },
          startedAt: new Date(),
        }),
      )
      try {
        const start = Date.now()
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

        await this.tasks.update(task.id, {
          status: 'completed',
          stage: 'done',
          outputJson: {
            suggestion_count: suggestions.length,
            audit_score: data.audit_score ?? null,
            model_error: data.model_error ?? null,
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
          suggestions,
          model: data.model ?? null,
          provider: data.provider ?? null,
          latencyMs: res.duration_ms ?? Date.now() - start,
          modelError: data.model_error ?? null,
          auditScore: data.audit_score ?? null,
          issueCount: data.issue_count ?? 0,
        }
      } catch (e) {
        await this.tasks.update(task.id, {
          status: 'failed',
          stage: null,
          errorMessage: e instanceof Error ? e.message : String(e),
          finishedAt: new Date(),
        })
        throw e
      }
    }

private async fetchHtml(url: string): Promise<string> {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 15000)
      try {
        const res = await fetch(url, {
          signal: controller.signal,
          redirect: 'follow',
          headers: { 'User-Agent': 'SeoGeo-Agent/1.0' },
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return await res.text()
      } catch (e) {
        throw new BadRequestException(`无法抓取页面(${url}): ${e instanceof Error ? e.message : String(e)}`)
      } finally {
        clearTimeout(timer)
      }
    }
  }
