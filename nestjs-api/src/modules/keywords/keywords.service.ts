import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { AiTask, Keyword } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsService } from '../projects/projects.service'

interface ExpandItem {
  keyword: string
  intent?: string
}

@Injectable()
export class KeywordsService {
  constructor(
    @InjectRepository(Keyword) private readonly keywords: Repository<Keyword>,
    @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
    private readonly ai: AiClientService,
    private readonly projects: ProjectsService,
  ) {}

  list(projectId?: number) {
    const where = projectId ? { project: { id: projectId } } : {}
    return this.keywords.find({
      where,
      order: { id: 'DESC' },
      take: 100,
      relations: { project: true },
    })
  }

  async expand(seed: string, count: number, projectId?: number) {
    const project = projectId
      ? await this.projects.findById(projectId)
      : await this.projects.findOrCreateDefault()

    const task = await this.tasks.save(
      this.tasks.create({
        taskType: 'keyword_expand',
        status: 'running',
        stage: 'llm_call',
        inputJson: { seed, count, project_id: project.id },
        startedAt: new Date(),
      }),
    )

    try {
      const start = Date.now()
      const res = await this.ai.expandKeywords(seed, count)
      const items = (res.data?.keywords ?? []) as ExpandItem[]
      const rows = this.keywords.create(
        items.map((k) => ({
          project,
          keyword: k.keyword,
          searchVolume: 0,
          kdScore: 0,
          intent: k.intent ?? null,
          clusterId: null,
          priorityScore: 0,
          status: 'draft',
        })),
      )
      await this.keywords.save(rows)

      await this.tasks.update(task.id, {
        status: 'completed',
        stage: 'done',
        outputJson: { keyword_count: rows.length },
        durationMs: Date.now() - start,
        modelProvider: res.data?.provider ?? null,
        modelName: res.data?.model ?? null,
        finishedAt: new Date(),
      })

      return {
        taskId: task.id,
        projectId: project.id,
        keywords: rows.map((r) => ({
          id: r.id,
          keyword: r.keyword,
          intent: r.intent,
          searchVolume: r.searchVolume,
        })),
        model: res.data?.model ?? null,
        provider: res.data?.provider ?? null,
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
}
