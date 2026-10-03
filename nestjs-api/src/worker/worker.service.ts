import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { hostname } from 'os'
import { QueueService } from '../common/queue.service'
import { TaskProgressService } from '../common/task-progress.service'
import { ArticlesService } from '../modules/articles/articles.service'
import { KeywordsService } from '../modules/keywords/keywords.service'
import { SerpService } from '../modules/serp/serp.service'
import { CompetitorsService } from '../modules/competitors/competitors.service'
import { BacklinksService } from '../modules/backlinks/backlinks.service'
import { AuditsService } from '../modules/audits/audits.service'

const TERMINAL = ['completed', 'failed', 'pending_review', 'canceled']

/**
 * 不做整任务重试的类型(PRD 8.3 的「失败重试」在条目级已经实现)。
 *
 * 这两类是批量任务:内部逐条 try/catch,失败条目的原因一并写进
 * output_json.results,任务本身仍算完成。只有系统性错误(Redis/DB/ai-service
 * 整体不可用)才会让 dispatch 抛出,此时把整批重跑一遍,等于把已经成功的条目
 * (竞品抓取 + 审计、外链 HEAD 探测)再烧一次算力和带宽,收益极小代价极大。
 */
const NO_RETRY_TYPES = new Set(['competitor_analyze_all', 'backlink_check'])

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * 异步任务 worker(PRD 4/8/11)。
 *
 * 为什么 worker 是 Node 而不是 Python:业务编排(文章落库、状态机、SEO 自检、
 *  ai_tasks 记账)全在 NestJS,Python 侧只做 AI 编排(PRD 6.3)。若让 Python
 *  worker 直接消费队列,就得把这套编排复制一份到 Python,两处迟早漂移。
 *  这里复用同一套 service,worker 只是「另起一个进程、不监听 HTTP」。
 */
@Injectable()
export class WorkerService implements OnModuleDestroy {
  private readonly logger = new Logger(WorkerService.name)
  /**
   * worker 实例标识。
   *
   * 默认取**容器主机名**而不是固定的 'worker-1':compose 里 `--scale worker=3` 时
   * 三个副本共享同一份 .env,若都用 'worker-1',在途列表名 `processing:worker-1#1`
   * 就会重合,而 recoverOrphans 是按前缀 glob 扫的 —— 任一副本启动都会 rpop 掉
   * **其他健康副本正在跑**的任务,并因 DB 已是 running 而直接判失败,用户看到的是
   * "重启导致中断",任务其实还在另一个副本里正常跑完。
   * 容器主机名在副本间天然唯一,且 `docker restart` 会保留它,所以"同 ID 重启后回收
   * 自己的在途任务"这个特性依然成立。显式传 WORKER_ID 时仍以它为准,便于演练脚本
   * 固定名字(见 scripts/verify-queue-concurrency.mjs)。
   */
  private readonly workerId = process.env.WORKER_ID?.trim() || hostname()
  private readonly concurrency = Math.max(1, Number(process.env.WORKER_CONCURRENCY || 2))
  private readonly maxAttempts = Math.max(1, Number(process.env.WORKER_MAX_ATTEMPTS || 2))
  // 租赁超时:超过这个时间仍在 lease 集合里、且 DB 仍是 queued 的任务视为进程崩溃遗留
  private readonly leaseMs = Number(process.env.WORKER_LEASE_MS || 30 * 60 * 1000)
  private readonly sweepMs = Number(process.env.WORKER_SWEEP_MS || 60 * 1000)

  private running = false
  private slots: Array<Promise<void>> = []
  private sweeper: ReturnType<typeof setInterval> | null = null

  constructor(
    private readonly queue: QueueService,
    private readonly progress: TaskProgressService,
    private readonly articles: ArticlesService,
    private readonly keywords: KeywordsService,
    private readonly serp: SerpService,
    private readonly competitors: CompetitorsService,
    private readonly backlinks: BacklinksService,
    private readonly audits: AuditsService,
  ) {}

  async start(): Promise<void> {
    if (this.running) return
    this.running = true

    const orphans = await this.queue.recoverOrphans(this.workerId)
    const { requeued, failed } = await this.settleOrphans(orphans)
    const reclaimed = await this.reclaim()
    this.logger.log(
      `worker ${this.workerId} 启动:并发 ${this.concurrency},最多尝试 ${this.maxAttempts} 次,` +
        `回收僵尸任务 ${reclaimed} 个,重启前在途 ${orphans.length} 个(重放 ${requeued} / 判失败 ${failed})`,
    )
    this.logger.log(`批量类型不做整任务重试(条目级已收敛): ${[...NO_RETRY_TYPES].join(', ')}`)

    this.slots = Array.from({ length: this.concurrency }, (_, i) => this.loop(`${this.workerId}#${i + 1}`))
    this.sweeper = setInterval(() => {
      void this.reclaim().catch((e) => this.logger.warn(`僵尸任务巡检失败: ${e}`))
    }, this.sweepMs)
  }

  async stop(): Promise<void> {
    if (!this.running) return
    this.running = false
    if (this.sweeper) clearInterval(this.sweeper)
    this.sweeper = null
    // 等在途任务收尾,避免正在生成的文章被硬切断
    await Promise.allSettled(this.slots)
    this.slots = []
    this.logger.log(`worker ${this.workerId} 已停止`)
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop()
  }

  // ---------- 内部 ----------

  private async reclaim(): Promise<number> {
    const ids = await this.queue.reclaimStale(this.leaseMs, (taskId) => this.progress.isStillQueued(taskId))
    return ids.length
  }

  /**
   * 处理「重启前还挂在自己名下」的任务。
   *
   * 三种情况必须分开处置,不能一律重放也不能一律丢弃:
   * - queued/pending:进程在领取后、真正开始前就死了 → 安全重放;
   * - running:任务执行到一半被打断 → **不重放**(重放会重复消耗算力,也可能写出
   *   半截数据),但必须给一个明确终态。之前这里只是把它放回队列,run() 又因为
   *   DB 是 running 而跳过,结果任务从队列消失、行永远停在 running,用户既看不到
   *   失败原因也没法在任务中心重试;
   * - 其它(已完成/失败/取消):崩溃发生在写终态之后、ack 之前 → 直接丢弃即可。
   */
  private async settleOrphans(ids: number[]): Promise<{ requeued: number; failed: number }> {
    let requeued = 0
    let failed = 0
    for (const taskId of ids) {
      const row = await this.progress.load(taskId)
      if (!row) {
        this.logger.warn(`重启回收:任务 ${taskId} 已不存在,丢弃`)
        continue
      }
      if (row.status === 'queued' || row.status === 'pending') {
        await this.queue.enqueue(taskId)
        requeued += 1
        continue
      }
      if (row.status === 'running') {
        await this.progress.fail(
          taskId,
          `worker ${this.workerId} 重启导致任务中断(未自动重放,避免重复消耗算力);` +
            `如需重跑请在任务中心重新发起`,
        )
        failed += 1
        this.logger.warn(`重启回收:任务 ${taskId} 执行中被中断,已标记失败`)
        continue
      }
      this.logger.log(`重启回收:任务 ${taskId} 已是终态 ${row.status},丢弃`)
    }
    return { requeued, failed }
  }

  private async loop(slot: string): Promise<void> {
    while (this.running) {
      try {
        // 心跳按「实例」登记而不是按槽位:运维看到的应该是"N 个 worker 在线",
        // 而不是"N 个并发槽"(stats.workers 直接来自这些键)
        await this.queue.heartbeat(this.workerId, `并发 ${this.concurrency}`)
        const taskId = await this.queue.claim(slot, 5)
        if (taskId == null) continue
        try {
          await this.run(taskId, slot)
        } finally {
          await this.queue.ack(slot, taskId)
        }
      } catch (e) {
        // Redis 抖动或 DB 短暂不可用:退避后继续,不能让循环退出导致 worker 假死
        this.logger.warn(`worker ${slot} 循环异常: ${e instanceof Error ? e.message : e}`)
        await sleep(3000)
      }
    }
  }

  private async run(taskId: number, slot: string): Promise<void> {
    const row = await this.progress.load(taskId)
    if (!row) {
      this.logger.warn(`队列中的任务 ${taskId} 在数据库中不存在,丢弃`)
      return
    }
    if (TERMINAL.includes(row.status)) {
      this.logger.log(`任务 ${taskId} 已是终态 ${row.status},跳过`)
      return
    }
    if (row.status === 'running') {
      // reclaim 只回收 queued,running 说明别的进程正在跑:绝不重复消费(会重复烧模型算力)
      this.logger.warn(`任务 ${taskId} 正在执行中,跳过以免重复消费`)
      return
    }

    const payload = (row.inputJson ?? {}) as Record<string, any>
    let lastError: unknown = null

    // 批量类型的重试在条目级已经做过(见 NO_RETRY_TYPES),这里不再整任务重跑
    const attempts = NO_RETRY_TYPES.has(row.taskType) ? 1 : this.maxAttempts

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        if (attempt > 1) this.logger.warn(`任务 ${taskId} 重试第 ${attempt} 次`)
        const claimed = await this.progress.begin(
          taskId,
          attempt === 1 ? 'starting' : 'retry',
          attempt === 1 ? `worker ${slot} 开始执行` : `第 ${attempt} 次尝试(PRD 8.3 失败重试)`,
          // 只有第一次尝试才是"领取":重试时状态已经是 running
          { claim: attempt === 1 },
        )
        if (!claimed) {
          // 条件更新没生效 → 状态已经不是 queued,说明别的 worker 先领走了。
          // 直接放弃,不能继续执行(会重复烧模型算力,且任务账本被写两遍)。
          this.logger.warn(`任务 ${taskId} 已被其他 worker 领走,放弃本次执行(避免重复消费)`)
          return
        }
        await this.dispatch(row.taskType, taskId, payload)
        return
      } catch (e) {
        lastError = e
        this.logger.warn(`任务 ${taskId} 第 ${attempt} 次执行失败: ${e instanceof Error ? e.message : e}`)
        if (attempt < attempts) await sleep(1000)
      }
    }
    if (attempts === 1 && this.maxAttempts > 1) {
      this.logger.warn(`任务 ${taskId}(${row.taskType})属于批量类型,不再整任务重试,已按失败落库`)
    }

    // 业务方法内部通常已标记失败;这里兜底,保证队列里的任务不会停在 running
    await this.progress.fail(taskId, lastError ?? '未知错误')
  }

  /** 任务类型 -> 业务方法。新增类型时同时更新 common/task-types.ts 的白名单 */
  private async dispatch(taskType: string, taskId: number, payload: Record<string, any>): Promise<void> {
    // payload 来自 ai_tasks.input_json(结构由入队方决定),类型由各 handler 内部收敛,
    // 这里统一按业务方法入参形状断言,避免每个 case 都写一遍结构校验
    const args = { ...payload, task_id: taskId }
    switch (taskType) {
      case 'article_generate':
        await this.articles.generateArticle(args as Parameters<ArticlesService['generateArticle']>[0])
        return
      case 'outline_generate':
        await this.articles.generateOutline(args as Parameters<ArticlesService['generateOutline']>[0])
        return
      case 'keyword_expand':
        await this.keywords.expand(
          String(payload.seed ?? ''),
          Number(payload.count ?? 10),
          payload.project_id ? Number(payload.project_id) : undefined,
          taskId,
        )
        return
      case 'rag_index': {
        // 同一类型支持两种入参:urls(抓页面入库)或 source_name + text(文本素材入库)
        const urls = Array.isArray(payload.urls) ? (payload.urls as string[]) : []
        if (urls.length > 0) {
          await this.articles.ragIndex({
            urls,
            project_id: payload.project_id ? Number(payload.project_id) : undefined,
            task_id: taskId,
          })
          return
        }
        const text = typeof payload.text === 'string' ? payload.text : ''
        if (text.trim().length > 0) {
          await this.articles.ragIndexText({
            source_name: String(payload.source_name ?? 'untitled'),
            text,
            project_id: payload.project_id ? Number(payload.project_id) : undefined,
            task_id: taskId,
          })
          return
        }
        throw new Error('rag_index 需要 payload.urls 或 payload.source_name + payload.text')
      }
      case 'serp_search':
        await this.serp.search(
          String(payload.query ?? ''),
          Number(payload.limit ?? 10),
          payload.project_id ? Number(payload.project_id) : undefined,
          taskId,
        )
        return
      case 'geo_enhance':
        // html 随 payload 传入(前端当前编辑的内容),worker 不回查文章
        await this.articles.geoEnhance({
          html: String(payload.html ?? ''),
          url: payload.url ? String(payload.url) : undefined,
          keyword: payload.keyword ? String(payload.keyword) : undefined,
          provider: payload.provider ? String(payload.provider) : undefined,
          model: payload.model ? String(payload.model) : undefined,
          project_id: payload.project_id ? Number(payload.project_id) : undefined,
          task_id: taskId,
        })
        return
      case 'article_compare':
        await this.articles.compare({
          keyword: String(payload.keyword ?? ''),
          outline: (payload.outline ?? {}) as Record<string, unknown>,
          context_chunks: Array.isArray(payload.context_chunks) ? (payload.context_chunks as Array<{ source_url: string; chunk: string }>) : [],
          with_rag: !!payload.with_rag,
          project_id: payload.project_id ? Number(payload.project_id) : undefined,
          models: Array.isArray(payload.models) ? (payload.models as Array<{ provider: string; model: string }>) : [],
          task_id: taskId,
        })
        return
      case 'competitor_analyze_all':
        await this.competitors.analyzeAll(
          payload.project_id ? Number(payload.project_id) : undefined,
          Array.isArray(payload.ids) ? (payload.ids as number[]) : undefined,
          payload.keyword ? String(payload.keyword) : undefined,
          taskId,
        )
        return
      case 'backlink_check':
        await this.backlinks.check(
          Array.isArray(payload.ids) ? (payload.ids as number[]) : undefined,
          payload.project_id ? Number(payload.project_id) : undefined,
          taskId,
        )
        return
      // ---------- 以下为"业务入口异步化"补齐的类型 ----------
      // 此前只有通用 POST /api/tasks 能异步跑长任务,而审计/关键词分析/竞品/章节重生成
      // 等入口只能同步阻塞请求;现在它们与生成任务走同一条队列。
      case 'page_audit':
        await this.audits.run({
          html: payload.html ? String(payload.html) : undefined,
          url: payload.url ? String(payload.url) : undefined,
          keyword: payload.keyword ? String(payload.keyword) : undefined,
          project_id: payload.project_id ? Number(payload.project_id) : undefined,
          task_id: taskId,
        })
        return
      case 'audit_rewrite':
        await this.audits.rewrite({
          html: payload.html ? String(payload.html) : undefined,
          url: payload.url ? String(payload.url) : undefined,
          keyword: payload.keyword ? String(payload.keyword) : undefined,
          project_id: payload.project_id ? Number(payload.project_id) : undefined,
          task_id: taskId,
        })
        return
      case 'keyword_analyze':
        await this.keywords.analyze(
          payload.project_id ? Number(payload.project_id) : undefined,
          taskId,
        )
        return
      case 'competitor_analyze':
        await this.competitors.analyze(
          Number(payload.competitor_id),
          payload.keyword ? String(payload.keyword) : undefined,
          taskId,
        )
        return
      case 'competitor_gap':
        await this.competitors.gap({
          ...(payload as Record<string, unknown>),
          project_id: payload.project_id ? Number(payload.project_id) : undefined,
          task_id: taskId,
        })
        return
      case 'article_outline_regen':
        // 给已有文章重做大纲:article_id 必填(异步路径没有"当前编辑的文章"这个上下文)
        await this.articles.regenerateOutlineForArticle(Number(payload.article_id), {
          intent: payload.intent ? String(payload.intent) : undefined,
          with_rag: !!payload.with_rag,
          task_id: taskId,
        })
        return
      case 'article_stage_regen':
        await this.articles.regenerateStage({
          ...(payload as Record<string, unknown>),
          project_id: payload.project_id ? Number(payload.project_id) : undefined,
          task_id: taskId,
        } as Parameters<ArticlesService['regenerateStage']>[0])
        return
      case 'article_pick':
        await this.articles.pick({
          ...(payload as Record<string, unknown>),
          project_id: payload.project_id ? Number(payload.project_id) : undefined,
          task_id: taskId,
        } as Parameters<ArticlesService['pick']>[0])
        return
      default:
        throw new Error(`未知任务类型: ${taskType}(worker 未实现对应 handler)`)
    }
  }
}
