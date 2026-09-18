import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { AiTask } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsService } from '../projects/projects.service'

export interface SerpResult {
  position: number
  title: string
  url: string
  snippet: string
  engine: string
}

export interface SerpSearchResult {
  taskId: number
  query: string
  projectId: number
  status: string
  message: string | null
  count: number
  results: SerpResult[]
  suggestions: string[]
  answers: string[]
  terms: string[]
  durationMs: number
}

@Injectable()
export class SerpService {
  constructor(
    @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
    private readonly ai: AiClientService,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * 调 ai-service 的 /serp/search。SearXNG 不可用时 ai-service 仍返回 200
   * (serp_status='unavailable'),这里如实透出给前端渲染降级态,而不是抛错。
   */
  async search(query: string, limit: number, projectId?: number): Promise<SerpSearchResult> {
    const project = projectId
      ? await this.projects.findById(projectId)
      : await this.projects.findOrCreateDefault()

    const task = await this.tasks.save(
      this.tasks.create({
        taskType: 'serp_search',
        status: 'running',
        stage: 'fetching',
        // ai_tasks 没有 project_id 列,把归属塞进 input_json(competitor_analyze 同此)。
        inputJson: { query, limit, project_id: project.id },
        startedAt: new Date(),
      }),
    )

    const start = Date.now()
    try {
      const res = await this.ai.searchSerp(query, limit)
      const data = (res.data ?? {}) as Record<string, any>
      const durationMs = res.duration_ms ?? Date.now() - start

      await this.tasks.update(task.id, {
        status: 'completed',
        stage: 'done',
        outputJson: {
          serp_status: data.serp_status ?? null,
          result_count: data.count ?? 0,
          term_count: Array.isArray(data.terms) ? data.terms.length : 0,
        },
        durationMs,
        traceId: res.trace_id ?? null,
        finishedAt: new Date(),
      })

      return {
        taskId: task.id,
        projectId: project.id,
        query: data.query ?? query,
        status: data.serp_status ?? 'unavailable',
        message: data.serp_message ?? null,
        count: data.count ?? 0,
        results: (data.results ?? []) as SerpResult[],
        suggestions: (data.suggestions ?? []) as string[],
        answers: (data.answers ?? []) as string[],
        terms: (data.terms ?? []) as string[],
        durationMs,
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      await this.tasks.update(task.id, {
        status: 'failed',
        stage: null,
        errorMessage: message,
        durationMs: Date.now() - start,
        finishedAt: new Date(),
      })
      throw e
    }
  }
}
