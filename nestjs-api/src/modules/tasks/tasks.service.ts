import { Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, MoreThan, Repository } from 'typeorm'
import { AiTask } from '../../entities'
import { QueueService, TaskEvent } from '../../common/queue.service'
import { TaskProgressService, TERMINAL_STATUSES } from '../../common/task-progress.service'
import { isQueueTaskType, QUEUE_TASK_LABELS, QUEUE_TASK_TYPES } from '../../common/task-types'

/**
 * 任务中心服务(PRD 7.4):列表 / 详情 / 异步入队 / SSE 进度流 / 队列观测。
 *
 * 队列的真相在 Postgres(ai_tasks),Redis 只负责「待执行 id + 进度事件」,
 * 因此 /api/tasks 的列表与详情在 Redis 挂掉时依然可用。
 */
@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
    private readonly queue: QueueService,
    private readonly progress: TaskProgressService,
  ) {}

  async list(filter?: { status?: string; projectId?: number; limit?: number }) {
    const limit = Math.min(Math.max(filter?.limit ?? 100, 1), 500)
    const where: Record<string, unknown> = {}
    if (filter?.status && filter.status !== 'all') {
      // running 筛选包含 queued:用户视角都是「没结束」
      where.status = filter.status === 'running' ? In(['running', 'queued']) : filter.status
    }
    const rows = await this.tasks.find({ where, order: { id: 'DESC' }, take: limit })
    const projectId = filter?.projectId
    const filtered = projectId
      ? rows.filter((r) => Number((r.inputJson as any)?.project_id) === Number(projectId))
      : rows
    return filtered.map((r) => this.toView(r))
  }

  async findOne(id: number) {
    const row = await this.tasks.findOne({ where: { id } })
    if (!row) throw new NotFoundException('任务不存在')
    return this.toView(row)
  }

  /**
   * 异步入队(PRD 4):立即返回 taskId,长耗时推理在 worker 进程里跑。
   * 同步接口全部保留,async 只是给长任务多一条通道,不替换既有行为。
   */
  async enqueue(dto: { task_type: string; payload?: Record<string, unknown>; project_id?: number }) {
    if (!isQueueTaskType(dto.task_type)) {
      throw new NotFoundException(
        `不支持异步执行的任务类型: ${dto.task_type}(支持: ${QUEUE_TASK_TYPES.join(', ')})`,
      )
    }
    const row = await this.progress.createQueued({
      taskType: dto.task_type,
      inputJson: dto.payload ?? {},
      projectId: dto.project_id,
    })
    let position: number
    try {
      position = await this.queue.enqueue(row.id)
    } catch (e) {
      // 入队失败必须让任务行也说清楚,否则会留下一个永远 queued 的幽灵任务
      await this.progress.fail(row.id, `任务队列不可用: ${e instanceof Error ? e.message : e}`)
      throw new ServiceUnavailableException('任务队列不可用,请检查 Redis(REDIS_URL)')
    }
    return {
      taskId: row.id,
      taskType: row.taskType,
      taskTypeLabel: QUEUE_TASK_LABELS[row.taskType] ?? row.taskType,
      status: 'queued',
      queuePosition: position,
      streamUrl: `/api/tasks/${row.id}/stream`,
    }
  }

  async cancel(id: number) {
    const row = await this.tasks.findOne({ where: { id } })
    if (!row) throw new NotFoundException('任务不存在')
    const ok = await this.progress.cancel(id)
    if (!ok) {
      return { taskId: id, canceled: false, status: row.status, message: '任务已开始执行,无法取消' }
    }
    return { taskId: id, canceled: true, status: 'canceled', message: '任务已取消' }
  }

  /** 任务中心顶部统计 + 队列水位(PRD 11 可观测性) */
  async stats() {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const [queued, running, failed24h, done24h] = await Promise.all([
      this.tasks.count({ where: { status: In(['queued', 'pending']) } }),
      this.tasks.count({ where: { status: 'running' } }),
      this.tasks.count({ where: { status: 'failed', createdAt: MoreThan(since) } }),
      this.tasks.count({
        where: { status: In(['completed', 'pending_review']), createdAt: MoreThan(since) },
      }),
    ])
    let queue: Awaited<ReturnType<QueueService['stats']>> | null = null
    let queueError: string | null = null
    try {
      queue = await this.queue.stats()
    } catch (e) {
      queueError = e instanceof Error ? e.message : String(e)
    }
    const finished = failed24h + done24h
    return {
      tasks: { queued, running, failed24h, done24h },
      errorRate24h: finished === 0 ? 0 : Math.round((failed24h / finished) * 1000) / 10,
      queue,
      queueError,
      supportedTypes: QUEUE_TASK_TYPES.map((t) => ({ type: t, label: QUEUE_TASK_LABELS[t] ?? t })),
    }
  }

  /**
   * SSE 进度流所需的两件东西:DB 快照(Redis state 会过期,或任务由别的实例跑过)
   * 与 Redis 订阅句柄。放在 service 里是为了让 controller 保持「只做协议」。
   */
  async initialEvent(id: number): Promise<TaskEvent | null> {
    const row = await this.tasks.findOne({ where: { id } })
    if (!row) throw new NotFoundException('任务不存在')
    return {
      taskId: row.id,
      status: row.status,
      stage: row.stage,
      progress: row.progress ?? 0,
      message: row.errorMessage ?? null,
      at: (row.updatedAt ?? row.createdAt ?? new Date()).toISOString(),
    }
  }

  subscribe(id: number, cb: (e: TaskEvent) => void): Promise<() => void> {
    return this.queue.subscribe(id, cb)
  }

  isTerminal(status: string): boolean {
    return TERMINAL_STATUSES.includes(status)
  }

  private toView(row: AiTask) {
    // 文章类任务在 output_json 里带了 article_id —— 任务中心据此直接在原地完成
    // 「通过 / 驳回 / 回退」,不必让用户自己跳到文章库再找那一篇(PRD 7.4)。
    const articleId = Number((row.outputJson as Record<string, unknown> | null)?.article_id)
    const hasArticle = Number.isFinite(articleId) && articleId > 0
    return {
      id: row.id,
      taskType: row.taskType,
      taskTypeLabel: QUEUE_TASK_LABELS[row.taskType] ?? row.taskType,
      status: row.status,
      stage: row.stage,
      progress: row.progress ?? 0,
      stages: row.stagesJson ?? [],
      attempts: row.attempts ?? 0,
      inputJson: row.inputJson,
      outputJson: row.outputJson,
      errorMessage: row.errorMessage,
      traceId: row.traceId,
      modelProvider: row.modelProvider,
      modelName: row.modelName,
      durationMs: row.durationMs,
      fallbackCount: row.fallbackCount,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      articleId: hasArticle ? articleId : null,
      // 只有"卡在人工审核门"的任务才给动作菜单:终态任务再给按钮只会让人误点
      review:
        hasArticle && row.status === 'pending_review'
          ? {
              articleId,
              endpoint: `/api/articles/${articleId}/review`,
              actions: [
                { action: 'approve', label: '通过', requiresNote: false },
                { action: 'rollback', label: '回退到大纲', requiresNote: false },
                { action: 'reject', label: '驳回', requiresNote: true },
              ],
            }
          : null,
    }
  }
}
