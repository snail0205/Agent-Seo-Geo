import { Injectable, NotFoundException } from '@nestjs/common'
  import { InjectRepository } from '@nestjs/typeorm'
  import { Repository } from 'typeorm'
  import { AiTask, Article } from '../../entities'
  import { AiClientService } from '../../common/ai-client.service'
  import { ProjectsService } from '../projects/projects.service'

  export interface OutlineDraft {
    title?: string
    meta_description?: string
    sections?: Array<{ type: string; text: string; suggestions?: string }>
    [key: string]: unknown
  }

  interface RagChunk {
    source_url: string
    chunk: string
  }

  @Injectable()
  export class ArticlesService {
    constructor(
      @InjectRepository(Article) private readonly articles: Repository<Article>,
      @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
      private readonly ai: AiClientService,
      private readonly projects: ProjectsService,
    ) {}

    list(projectId?: number) {
      const where = projectId ? { project: { id: projectId } } : {}
      return this.articles.find({
        where,
        order: { id: 'DESC' },
        take: 50,
        relations: { project: true },
      })
    }

    async findOne(id: number) {
      const article = await this.articles.findOne({ where: { id }, relations: { project: true } })
      if (!article) throw new NotFoundException('文章不存在')
      return article
    }

    async generateOutline(dto: {
      keyword: string
      intent?: string
      project_id?: number
      with_rag?: boolean
    }) {
      const project = dto.project_id
        ? await this.projects.findById(dto.project_id)
        : await this.projects.findOrCreateDefault()

      const task = await this.tasks.save(
        this.tasks.create({
          taskType: 'outline_generate',
          status: 'running',
          stage: 'rag_search',
          inputJson: { keyword: dto.keyword, intent: dto.intent, with_rag: !!dto.with_rag, project_id: project.id },
          startedAt: new Date(),
        }),
      )

      try {
        const start = Date.now()
        let contextChunks: RagChunk[] = []
        let ragChunks = 0
        if (dto.with_rag) {
          try {
            const rag = await this.ai.searchRag(project.id, dto.keyword, 6)
            contextChunks = ((rag.data?.results ?? []) as RagChunk[]).map((r) => ({
              source_url: r.source_url,
              chunk: r.chunk,
            }))
            ragChunks = contextChunks.length
          } catch (e) {
            await this.tasks.update(task.id, { stage: 'rag_search_failed' })
          }
        }

        await this.tasks.update(task.id, { stage: 'llm_call' })
        const res = await this.ai.generateOutline(dto.keyword, dto.intent, contextChunks)
        const outline = res.data.outline as OutlineDraft

        await this.tasks.update(task.id, {
          status: 'completed',
          stage: 'done',
          outputJson: { title: outline.title, section_count: outline.sections?.length ?? 0, rag_chunks: ragChunks },
          durationMs: Date.now() - start,
          modelProvider: res.data.provider ?? null,
          modelName: res.data.model ?? null,
          finishedAt: new Date(),
        })

        return {
          taskId: task.id,
          projectId: project.id,
          outline,
          ragChunks,
          model: res.data.model ?? null,
          provider: res.data.provider ?? null,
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

    async generateArticle(dto: {
      keyword: string
      outline: OutlineDraft
      context_chunks?: RagChunk[]
      project_id?: number
      keyword_id?: number
    }) {
      const project = dto.project_id
        ? await this.projects.findById(dto.project_id)
        : await this.projects.findOrCreateDefault()

      const task = await this.tasks.save(
        this.tasks.create({
          taskType: 'article_generate',
          status: 'running',
          stage: 'llm_call',
          inputJson: { keyword: dto.keyword, sections: dto.outline.sections?.length ?? 0, project_id: project.id },
          startedAt: new Date(),
        }),
      )

      try {
        const start = Date.now()
        const res = await this.ai.generateArticle(dto.keyword, dto.outline, dto.context_chunks ?? [])
        const title = (dto.outline.title as string) || dto.keyword

        const row = await this.articles.save(
          this.articles.create({
            project,
            title,
            contentHtml: res.data.html,
            outlineJson: dto.outline,
            status: 'draft',
            modelProvider: res.data.provider ?? null,
            modelName: res.data.model ?? null,
          }),
        )

        await this.tasks.update(task.id, {
          status: 'completed',
          stage: 'done',
          outputJson: { article_id: row.id, title, html_chars: res.data.html?.length ?? 0 },
          durationMs: Date.now() - start,
          modelProvider: res.data.provider ?? null,
          modelName: res.data.model ?? null,
          finishedAt: new Date(),
        })

        return {
          taskId: task.id,
          article: {
            id: row.id,
            title: row.title,
            html: row.contentHtml,
            model: res.data.model ?? null,
            provider: res.data.provider ?? null,
            latencyMs: res.duration_ms ?? Date.now() - start,
          },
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