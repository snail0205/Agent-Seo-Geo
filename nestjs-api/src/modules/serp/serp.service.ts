import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { AiTask } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { TaskProgressService } from '../../common/task-progress.service'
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
    private readonly progress: TaskProgressService,
  ) {}

  /**
   * 调 ai-service 的 /serp/search。SearXNG 不可用时 ai-service 仍返回 200
   * (serp_status='unavailable'),这里如实透出给前端渲染降级态,而不是抛错。
   * taskId 由 worker 传入时复用队列任务行(异步执行路径)。
   */
  async search(query: string, limit: number, projectId?: number, taskId?: number): Promise<SerpSearchResult> {
    const project = projectId
      ? await this.projects.findById(projectId)
      : await this.projects.findOrCreateDefault()

    const task = taskId
      ? { id: taskId }
      : await this.progress.createRunning({
          taskType: 'serp_search',
          stage: 'fetching',
          // ai_tasks 没有 project_id 列,把归属塞进 input_json(competitor_analyze 同此)。
          inputJson: { query, limit, project_id: project.id },
        })

    const start = Date.now()
    try {
      await this.progress.stage(task.id, 'fetching', 20, `检索 SERP:${query}`)
      const res = await this.ai.searchSerp(query, limit)
      const data = (res.data ?? {}) as Record<string, any>
      const durationMs = res.duration_ms ?? Date.now() - start

      await this.progress.finish(
        task.id,
        {
          status: 'completed',
          stage: 'done',
          outputJson: {
            serp_status: data.serp_status ?? null,
            result_count: data.count ?? 0,
            term_count: Array.isArray(data.terms) ? data.terms.length : 0,
          },
          durationMs,
          traceId: res.trace_id ?? null,
        },
        data.serp_status === 'unavailable'
          ? `SearXNG 不可用,已降级(0 条结果)`
          : `得到 ${data.count ?? 0} 条结果`,
      )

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
      await this.progress.fail(task.id, e, { durationMs: Date.now() - start })
      throw e
    }
  }
}
