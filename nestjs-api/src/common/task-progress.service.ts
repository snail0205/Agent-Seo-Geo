import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { AiTask } from '../entities'
import { QueueService } from './queue.service'

/** 终态:到达任一状态后 SSE 可以关闭,worker 也不会再写进度 */
export const TERMINAL_STATUSES = ['completed', 'failed', 'pending_review', 'canceled']

export interface StageSnapshot {
  stage: string
  at: string
  progress: number
  durationMs: number | null
}

/**
 * ai_tasks 的阶段/进度写入器(PRD 7.4 阶段进度 + PRD 4 实时进度推送)。
 *
 * 同步接口与异步 worker 共用同一套写入路径,因此:
 * - 同步调用同样会落进度事件(前端若恰好订阅了也能看到,不影响既有行为);
 * - 异步任务只是「先建 queued 行 → worker 领走后复用同一行」,不产生重复任务记录。
 */
@Injectable()
export class TaskProgressService {
  private readonly logger = new Logger(TaskProgressService.name)

  constructor(
    @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
    private readonly queue: QueueService,
  ) {}

  /** 异步入口:先落一条 queued 行,用户立刻拿到 taskId(PRD 4 长耗时任务不阻塞请求) */
  async createQueued(input: {
    taskType: string
    inputJson?: Record<string, unknown> | null
    projectId?: number
  }): Promise<AiTask> {
    const row = await this.tasks.save(
      this.tasks.create({
        taskType: input.taskType,
        status: 'queued',
        stage: 'queued',
        progress: 0,
        inputJson: { ...(input.inputJson ?? {}), project_id: input.projectId ?? null },
        stagesJson: [],
        updatedAt: new Date(),
      }),
    )
    await this.emit(row.id, {
      status: 'queued',
      stage: 'queued',
      progress: 0,
      message: '已进入队列',
    })
    return row
  }

  /** 同步入口:保持既有行为的「立即 running」建行 */
  async createRunning(input: {
    taskType: string
    stage?: string | null
    inputJson?: Record<string, unknown> | null
  }): Promise<AiTask> {
    return this.tasks.save(
      this.tasks.create({
        taskType: input.taskType,
        status: 'running',
        stage: input.stage ?? null,
        progress: 0,
        inputJson: input.inputJson ?? null,
        stagesJson: [],
        attempts: 1,
        startedAt: new Date(),
        updatedAt: new Date(),
      }),
    )
  }

  /**
   * worker 领走任务:queued -> running。
   *
   * `claim=true`(默认)时用**条件更新**做原子领取:UPDATE 带上 `status IN ('queued','pending')`,
   * 只有真正把状态从 queued 改成 running 的那次调用拿到 affected=1。
   * 之前的 `findOne` + 无条件 `update` 是检查-使用竞态:两个 worker 可能都读到 queued
   * 然后都往下执行,同一任务被并发跑两次(worker.service 里 `row.status === 'running'`
   * 的软判断也只能缩小窗口,不能消除)。
   *
   * 返回 false 表示没领到(别的 worker 已经领走),调用方必须放弃该任务。
   *
   * `claim=false` 用于**同一 worker 的重试**(attempt>1):那时状态已经是 running,
   * 再要求 queued 会把 PRD 8.3 的失败重试全部拒绝掉。
   */
  async begin(
    taskId: number,
    stage: string,
    message?: string,
    options?: { claim?: boolean },
  ): Promise<boolean> {
    const row = await this.tasks.findOne({ where: { id: taskId } })
    if (!row) throw new Error(`任务不存在: ${taskId}`)
    const progress = Math.max(row.progress ?? 0, 1)

    if (options?.claim === false) {
      await this.tasks.update(taskId, {
        status: 'running',
        stage,
        progress,
        attempts: (row.attempts ?? 0) + 1,
        startedAt: row.startedAt ?? new Date(),
        updatedAt: new Date(),
        errorMessage: null,
      })
    } else {
      const res = await this.tasks
        .createQueryBuilder()
        .update(AiTask)
        .set({
          status: 'running',
          stage,
          progress,
          attempts: (row.attempts ?? 0) + 1,
          startedAt: row.startedAt ?? new Date(),
          updatedAt: new Date(),
          errorMessage: null,
        })
        .where('id = :id', { id: taskId })
        .andWhere("status IN ('queued','pending')")
        .execute()
      if ((res.affected ?? 0) === 0) return false
    }

    await this.appendStage(taskId, stage, progress)
    await this.emit(taskId, {
      status: 'running',
      stage,
      progress,
      message: message ?? '开始执行',
    })
    return true
  }

  /** 阶段推进:写 stage/progress/时间线,并广播给订阅者 */
  async stage(taskId: number, stage: string, progress: number, message?: string): Promise<void> {
    const pct = Math.max(0, Math.min(100, Math.round(progress)))
    await this.tasks.update(taskId, {
      stage,
      progress: pct,
      updatedAt: new Date(),
    })
    await this.appendStage(taskId, stage, pct)
    await this.emit(taskId, { status: 'running', stage, progress: pct, message })
  }

  /** 终态写入。patch 透传业务字段(outputJson / model / durationMs ...) */
  async finish(
    taskId: number,
    patch: Partial<AiTask> & { status: string },
    message?: string,
  ): Promise<void> {
    const status = patch.status
    const row = await this.tasks.findOne({ where: { id: taskId } })
    const progress = status === 'completed' || status === 'pending_review' ? 100 : (row?.progress ?? 0)
    // 这里必须 as any:TypeORM 的 _QueryDeepPartialEntity 对 jsonb 字段要求
    // 每个属性都是 DeepPartial,而我们是整体替换 output_json(既有代码同样这么做)
    const update: Record<string, unknown> = {
      ...patch,
      progress,
      updatedAt: new Date(),
      finishedAt: patch.finishedAt ?? new Date(),
      // 未显式给出阶段时,按终态补一个可读阶段名
      stage: patch.stage !== undefined ? patch.stage : status,
    }
    await this.tasks.update(taskId, update as any)
    await this.appendStage(taskId, String(patch.stage ?? status), progress)
    await this.emit(taskId, {
      status,
      stage: (patch.stage as string | null | undefined) ?? status,
      progress,
      message: message ?? (status === 'failed' ? '执行失败' : '已完成'),
    })
  }

  async fail(taskId: number, error: unknown, patch: Partial<AiTask> = {}): Promise<void> {
    const message = error instanceof Error ? error.message : String(error)
    await this.finish(taskId, { ...patch, status: 'failed', errorMessage: message }, message)
  }

  /** 取消:仅对仍在队列里(从未开始)的任务有意义 */
  async cancel(taskId: number): Promise<boolean> {
    const row = await this.tasks.findOne({ where: { id: taskId } })
    if (!row) return false
    if (!['queued', 'pending'].includes(row.status)) return false
    await this.finish(taskId, { status: 'canceled', stage: 'canceled' }, '已被取消')
    return true
  }

  /** 僵尸任务回收判断:只有从未开始的才能安全重放 */
  async isStillQueued(taskId: number): Promise<boolean> {
    const row = await this.tasks.findOne({ where: { id: taskId } })
    return !!row && ['queued', 'pending'].includes(row.status)
  }

  /** worker 领取任务后需要 task_type 与入队时的 payload */
  async load(taskId: number): Promise<AiTask | null> {
    return this.tasks.findOne({ where: { id: taskId } })
  }

  /** 队列/worker 侧读取(SSE 首帧用 DB 兜底,避免 Redis state 过期后丢进度) */
  async snapshot(taskId: number): Promise<TaskEventLike | null> {
    const row = await this.tasks.findOne({ where: { id: taskId } })
    if (!row) return null
    return {
      taskId: row.id,
      status: row.status,
      stage: row.stage,
      progress: row.progress ?? 0,
      message: row.errorMessage ?? null,
      at: (row.updatedAt ?? row.createdAt ?? new Date()).toISOString(),
    }
  }

  // ---------- 内部 ----------

  private async appendStage(taskId: number, stage: string, progress: number): Promise<void> {
    // 时间线耗时 = 上一节点进入时间 -> 现在,失败不致命(仅观测数据)
    try {
      const rows = (await this.tasks.query(
        `SELECT stages_json -> -1 AS last FROM ai_tasks WHERE id = $1`,
        [taskId],
      )) as Array<{ last: StageSnapshot | null }>
      const last = rows?.[0]?.last ?? null
      const now = Date.now()
      const durationMs = last?.at ? Math.max(0, now - new Date(last.at).getTime()) : null
      const entry: StageSnapshot = { stage, at: new Date(now).toISOString(), progress, durationMs }
      await this.tasks.query(
        `UPDATE ai_tasks
            SET stages_json = COALESCE(stages_json, '[]'::jsonb) || $1::jsonb
          WHERE id = $2`,
        [JSON.stringify([entry]), taskId],
      )
    } catch (e) {
      this.logger.warn(`阶段时间线写入失败 task=${taskId}: ${e}`)
    }
  }

  private async emit(
    taskId: number,
    payload: { status: string; stage: string | null; progress: number; message?: string },
  ): Promise<void> {
    try {
      await this.queue.publish({
        taskId,
        status: payload.status,
        stage: payload.stage,
        progress: payload.progress,
        message: payload.message ?? null,
        at: new Date().toISOString(),
      })
    } catch (e) {
      // Redis 掉线不能影响业务主流程:进度推送是增强,不是依赖
      this.logger.warn(`进度事件发布失败 task=${taskId}: ${e}`)
    }
  }
}

interface TaskEventLike {
  taskId: number
  status: string
  stage: string | null
  progress: number
  message: string | null
  at: string
}
