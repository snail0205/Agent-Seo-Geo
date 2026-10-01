import { Injectable } from '@nestjs/common'
  import { InjectRepository } from '@nestjs/typeorm'
  import { Repository } from 'typeorm'
  import { AiTask, Keyword } from '../../entities'
  import { AiClientService } from '../../common/ai-client.service'
  import { TaskProgressService } from '../../common/task-progress.service'
  import { ProjectsService } from '../projects/projects.service'

  interface EnrichedItem {
    keyword: string
    intent?: string
    search_volume?: number
    kd?: number
    cluster_id?: number
    cluster_name?: string
    cluster_similarity?: number
    priority_score?: number
    source?: string
    /** ai-service 给出的 SERP 依据词(命中真实搜索结果的语料),空数组 = 纯模型估算 */
    grounded_terms?: string[]
  }

  export interface ClusterMeta {
    method: 'vector' | 'label'
    embed_model?: string | null
    embed_provider?: string | null
    threshold?: number | null
  }

  @Injectable()
  export class KeywordsService {
    constructor(
      @InjectRepository(Keyword) private readonly keywords: Repository<Keyword>,
      @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
      private readonly ai: AiClientService,
      private readonly projects: ProjectsService,
      private readonly progress: TaskProgressService,
    ) {}

    list(projectId?: number) {
      const where = projectId ? { project: { id: projectId } } : {}
      return this.keywords.find({
        where,
        order: { id: 'DESC' },
        take: 500,
        relations: { project: true },
      })
    }

    async expand(seed: string, count: number, projectId?: number, taskId?: number) {
      const project = projectId
        ? await this.projects.findById(projectId)
        : await this.projects.findOrCreateDefault()

      const task = taskId
        ? { id: taskId }
        : await this.progress.createRunning({
            taskType: 'keyword_expand',
            stage: 'llm_call',
            inputJson: { seed, count, project_id: project.id },
          })

      try {
        const start = Date.now()
        await this.progress.stage(task.id, 'llm_call', 20, `扩展种子词:${seed}`)
        const res = await this.ai.expandKeywords(seed, count)
        const items = (res.data?.keywords ?? []) as EnrichedItem[]
        const rows = this.keywords.create(
          items.map((k) => ({
            project,
            keyword: k.keyword,
            searchVolume: k.search_volume ?? 0,
            kdScore: k.kd ?? 0,
            intent: k.intent ?? null,
            clusterId: k.cluster_id ?? null,
            clusterName: k.cluster_name ?? null,
            clusterSimilarity: k.cluster_similarity ?? null,
            priorityScore: k.priority_score ?? 0,
            source: k.source === 'serp' ? 'serp' : 'model',
            // 依据词落库,前端才能回答"凭什么说这个词有 SERP 依据",而不是只有一个标记
            groundedTerms: Array.isArray(k.grounded_terms) ? k.grounded_terms.slice(0, 5) : null,
            status: 'draft',
          })),
        )
        await this.keywords.save(rows)

        await this.progress.finish(
          task.id,
          {
            status: 'completed',
            stage: 'done',
            outputJson: {
              keyword_count: rows.length,
              serp_status: res.data?.serp_status ?? null,
              serp_result_count: res.data?.serp_result_count ?? 0,
              // Ollama 分段时间透传到任务记录:任务中心能直接看出这次慢在模型加载
              // 还是 token 生成(load_ms 高=模型被换出过;eval_ms 高=生成量大)
              timings: res.data?.timings ?? null,
              serp_keyword_count: rows.filter((r) => r.source === 'serp').length,
            },
            durationMs: Date.now() - start,
            traceId: res.trace_id ?? null,
            fallbackCount: res.data?.fallback_count ?? 0,
            modelProvider: res.data?.provider ?? null,
            modelName: res.data?.model ?? null,
          },
          `扩展出 ${rows.length} 个关键词`,
        )

        return {
          taskId: task.id,
          projectId: project.id,
          keywords: rows.map((r) => this.toClient(r)),
          model: res.data?.model ?? null,
          provider: res.data?.provider ?? null,
          latencyMs: res.duration_ms ?? Date.now() - start,
          clustering: (res.data?.clustering as ClusterMeta | undefined) ?? null,
          serpStatus: res.data?.serp_status ?? null,
          serpResultCount: res.data?.serp_result_count ?? 0,
          serpMessage: res.data?.serp_message ?? null,
        }
      } catch (e) {
        await this.progress.fail(task.id, e)
        throw e
      }
    }

    async analyze(projectId?: number, taskId?: number) {
      const project = projectId
        ? await this.projects.findById(projectId)
        : await this.projects.findOrCreateDefault()

      const stored = await this.keywords.find({
        where: { project: { id: project.id } },
        take: 500,
      })
      if (!stored.length) {
        // 异步路径的任务行由入队时创建、worker 已置为 running:这里什么都不做会
        // 让它永远停在 running(worker 只在抛异常时兜底标失败)。空项目不是错误,
        // 按「完成、无产出」结掉。
        if (taskId) {
          await this.progress.finish(
            taskId,
            {
              status: 'completed',
              stage: 'done',
              outputJson: { keyword_count: 0 },
              finishedAt: new Date(),
            },
            '项目下暂无可分析的关键词',
          )
        }
        return { taskId: taskId ?? null, projectId: project.id, keywords: [] }
      }

      const task = taskId
        ? { id: taskId }
        : await this.progress.createRunning({
            taskType: 'keyword_analyze',
            stage: 'llm_call',
            inputJson: { project_id: project.id, keyword_count: stored.length },
          })

      try {
        const start = Date.now()
        const res = await this.ai.analyzeKeywords(
          stored.map((k) => ({ keyword: k.keyword, intent: k.intent ?? undefined })),
        )
        await this.progress.stage(task.id, 'llm_call', 40, `分析 ${stored.length} 个关键词`)
        const enriched = (res.data?.keywords ?? []) as EnrichedItem[]
        const byKeyword = new Map(enriched.map((k) => [k.keyword, k]))

        const rows: Keyword[] = []
        for (const row of stored) {
          const m = byKeyword.get(row.keyword)
          if (!m) continue
          if (m.intent) row.intent = m.intent
          if (m.search_volume !== undefined) row.searchVolume = m.search_volume
          if (m.kd !== undefined) row.kdScore = m.kd
          if (m.cluster_id !== undefined) row.clusterId = m.cluster_id
          if (m.cluster_name) row.clusterName = m.cluster_name
          if (m.cluster_similarity !== undefined) row.clusterSimilarity = m.cluster_similarity
          if (m.priority_score !== undefined) row.priorityScore = m.priority_score
          rows.push(row)
        }
        await this.keywords.save(rows)

        await this.progress.finish(task.id, {
          status: 'completed',
          stage: 'done',
          outputJson: { keyword_count: rows.length },
          durationMs: Date.now() - start,
          traceId: res.trace_id ?? null,
          fallbackCount: res.data?.fallback_count ?? 0,
          modelProvider: res.data?.provider ?? null,
          modelName: res.data?.model ?? null,
          finishedAt: new Date(),
        })

        return {
          taskId: task.id,
          projectId: project.id,
          keywords: rows.map((r) => this.toClient(r)),
          model: res.data?.model ?? null,
          provider: res.data?.provider ?? null,
          latencyMs: res.duration_ms ?? Date.now() - start,
          clustering: (res.data?.clustering as ClusterMeta | undefined) ?? null,
        }
      } catch (e) {
        await this.progress.fail(task.id, e)
        throw e
      }
    }

    private toClient(r: Keyword) {
      return {
        id: r.id,
        keyword: r.keyword,
        intent: r.intent,
        searchVolume: r.searchVolume,
        kdScore: r.kdScore,
        clusterId: r.clusterId,
        clusterName: r.clusterName,
        clusterSimilarity: r.clusterSimilarity,
        priorityScore: r.priorityScore,
        source: r.source ?? 'model',
        groundedTerms: r.groundedTerms ?? [],
      }
    }
  }