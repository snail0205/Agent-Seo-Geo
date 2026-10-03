import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common'
import { Redis } from 'ioredis'

/**
 * 异步任务队列(PRD 5.1「Redis：任务队列、状态缓存、限流」)。
 *
 * 设计取舍：
 * - 队列里只放 ai_tasks.id,业务数据一律以 Postgres 为准(避免 Redis 与 DB 两份真相)。
 * - BRPOPLPUSH pending -> processing:<workerId> 原子领取,天然支持多 worker 竞争消费。
 * - 进度事件走 pub/sub,同时写一份 state hash,给「事件已过、SSE 才连上」的迟到订阅者兜底。
 * - Redis 不可用时不阻塞同步接口:所有方法抛错由调用方决定降级,业务服务本身不 import Redis。
 */
export interface TaskEvent {
  taskId: number
  status: string
  stage: string | null
  progress: number
  message?: string | null
  at: string
}

const PENDING_KEY = 'seogeo:q:ai:pending'
const LEASE_KEY = 'seogeo:q:ai:lease'
const processingKey = (workerId: string) => `seogeo:q:ai:processing:${workerId}`
const stateKey = (taskId: number) => `seogeo:task:${taskId}`
const channelKey = (taskId: number) => `seogeo:task:${taskId}:events`
const workerKey = (workerId: string) => `seogeo:worker:${workerId}`

// state hash 只用于迟到订阅兜底与运维排查,24h 后自然过期
const STATE_TTL_SECONDS = 24 * 60 * 60
const WORKER_TTL_SECONDS = 45

type Listener = (event: TaskEvent) => void

@Injectable()
export class QueueService implements OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name)
  private readonly url = process.env.REDIS_URL || 'redis://localhost:6379'

  /** 命令连接(非阻塞命令共用一条) */
  private cmd: Redis | null = null
  /**
   * 阻塞连接:每个并发槽一条,不能共用。
   * 共用时 ioredis 会把第二条 BRPOPLPUSH 排在客户端缓冲区里,服务端任意时刻
   * 只有一条命令真正阻塞,任务必须等到当前 5s 阻塞窗口超时才被领取 —— 实测
   * 入队到开始稳定延迟 5.0~5.2 秒(见 commit 里的验证数据)。
   */
  private readonly blocking = new Map<string, Redis>()
  private sub: Redis | null = null

  private readonly listeners = new Map<number, Set<Listener>>()
  private subReady: Promise<void> | null = null
  private loggedDown = false

  // ---------- 连接管理 ----------

  private client(kind: 'cmd'): Redis {
    if (this.cmd && kind === 'cmd') return this.cmd
    const conn = new Redis(this.url, {
      maxRetriesPerRequest: 2,
      // 连接建立前发出的命令先入队(启动瞬间必然发生),否则直接抛
      // "Stream isn't writeable and enableOfflineQueue options is false"
      enableOfflineQueue: true,
      // 命令超时:Redis 真挂掉时接口要在秒级失败,而不是挂到 socket 超时
      commandTimeout: 3000,
      lazyConnect: false,
      retryStrategy: (times) => Math.min(times * 200, 3000),
    })
    this.attach(conn)
    this.cmd = conn
    return conn
  }

  private blockingClient(slot: string): Redis {
    const existing = this.blocking.get(slot)
    if (existing) return existing
    const conn = new Redis(this.url, {
      // 阻塞命令的规范要求:不能因超时重试而打断 BRPOPLPUSH
      maxRetriesPerRequest: null,
      enableOfflineQueue: true,
      lazyConnect: false,
      retryStrategy: (times) => Math.min(times * 200, 3000),
    })
    this.attach(conn)
    this.blocking.set(slot, conn)
    return conn
  }

  private attach(conn: Redis): void {
    conn.on('error', (e) => {
      if (!this.loggedDown) {
        this.loggedDown = true
        this.logger.warn(`Redis 连接异常(${this.url}): ${e.message}`)
      }
    })
    conn.on('ready', () => {
      this.loggedDown = false
    })
  }

  // ---------- 生产者 ----------

  /** 入队并返回当前排队位置(含自己),供接口回显「前面还有 N 个」 */
  async enqueue(taskId: number): Promise<number> {
    const conn = this.client('cmd')
    await conn.lpush(PENDING_KEY, String(taskId))
    const depth = await conn.llen(PENDING_KEY)
    return depth
  }

  // ---------- 消费者 ----------

  /**
   * 原子领取一个任务:BRPOPLPUSH pending -> processing:<workerId>。
   * 超时返回 null,让 worker 循环得以检查退出信号。
   */
  async claim(workerId: string, timeoutSeconds = 5): Promise<number | null> {
    const conn = this.blockingClient(workerId)
    const raw = await conn.brpoplpush(PENDING_KEY, processingKey(workerId), timeoutSeconds)
    if (!raw) return null
    const taskId = Number(raw)
    if (!Number.isFinite(taskId)) {
      this.logger.error(`队列中出现非法 taskId: ${raw}`)
      await conn.lrem(processingKey(workerId), 1, raw)
      return null
    }
    // 租赁时间戳:进程崩溃后由 reclaimStale 按「DB 仍是 queued」安全回收
    await conn.zadd(LEASE_KEY, Date.now(), String(taskId))
    // 顺带刷新心跳:长任务期间循环顶部的心跳会过期,而"worker 看起来已死"是
    // 回收逻辑的判断依据之一。领取动作本身就是一次"我还活着"的证明。
    await this.heartbeat(workerId)
    return taskId
  }

  /** 任务结束(成功/失败/取消)后从在途列表移除 */
  async ack(workerId: string, taskId: number): Promise<void> {
    const conn = this.client('cmd')
    await conn
      .multi()
      .lrem(processingKey(workerId), 1, String(taskId))
      .zrem(LEASE_KEY, String(taskId))
      .exec()
  }

  /**
   * 取出自己名下的在途任务(同一 WORKER_ID 重启)。
   *
   * 必须按前缀扫 processing:<workerId>* —— 并发槽把它自己的在途任务放在
   * processing:<workerId>#<slot> 下(见 claim),只查精确 key 会一个都看不到:
   * 同 ID 重启时被中断的任务既不会被重放、也不会被判失败,直接变成 running 幽灵。
   * 这个 bug 只有"杀掉 worker 再重启"的演练才会暴露,单跑任务永远看不到。
   *
   * 只「取出」不「处理」:是否重放由调用方按 DB 状态决定(见 worker.service)。
   */
  async recoverOrphans(workerId: string): Promise<number[]> {
    const conn = this.client('cmd')
    // workerId 来自环境变量,顺手把 glob 元字符转义掉,避免误扫别的 worker
    const pattern = `seogeo:q:ai:processing:${workerId.replace(/[*?[\]]/g, '?')}*`
    const keys = await conn.keys(pattern)
    const ids: number[] = []
    for (const key of keys) {
      for (;;) {
        const raw = await conn.rpop(key)
        if (!raw) break
        const taskId = Number(raw)
        if (Number.isFinite(taskId)) ids.push(taskId)
        await conn.zrem(LEASE_KEY, raw)
      }
    }
    if (ids.length > 0) {
      this.logger.warn(`worker ${workerId} 启动发现自己的在途任务 ${ids.length} 个: ${ids.join(', ')}`)
    }
    return ids
  }

  /**
   * 跨 worker 的僵尸任务回收:进程被杀后其 processing 列表无人认领。
   * 仅当 DB 中仍是 queued(从未真正开始)才重新入队 —— running 的任务可能是长耗时
   * 的本地模型推理,贸然重放会重复消耗算力,交给人工在任务中心判断。
   *
   * 并发安全:多个 worker 的 sweeper 每 60s 会同时扫描,可能同时选中同一个 stale id。
   * 原先的写法是「lrem → lpush」,两步都不排他,交错执行(A.lrem 落空 → B.lrem 落空
   * → A.lpush → B.lpush)会让 pending 里出现两份相同 id,两个 worker 各领一份,
   * **同一任务被并发执行两次**(article_generate 会多插一篇文章行,rag_index 会重复写向量)。
   *
   * 现在用 ZREM 的返回值当原子互斥:ZREM 是原子的且返回实际删除数,只有第一个
   * 摘掉租约的 sweeper 拿到 1,其余拿到 0 直接跳过。重新入队的两步也收进一次 MULTI,
   * 避免 pending 在中间态短暂丢失该任务。
   */
  async reclaimStale(
    leaseMs: number,
    isStillQueued: (taskId: number) => Promise<boolean>,
  ): Promise<number[]> {
    const conn = this.client('cmd')
    const cutoff = Date.now() - leaseMs
    const stale = await conn.zrangebyscore(LEASE_KEY, '-inf', cutoff, 'LIMIT', 0, 50)
    if (stale.length === 0) return []
    // KEYS 是 O(N) 的阻塞命令:提到循环外扫一次,不要每个任务扫一遍
    const processingLists = await conn.keys('seogeo:q:ai:processing:*')
    const reclaimed: number[] = []
    for (const raw of stale) {
      const taskId = Number(raw)
      // 先抢租约:抢不到说明另一个 sweeper 正在处理它,直接跳过(不能先判 DB,
      // 否则两个 sweeper 都会通过 isStillQueued 再各自入队一次)
      const won = await conn.zrem(LEASE_KEY, raw)
      if (won !== 1) continue
      if (!(await isStillQueued(taskId))) {
        // 已经开始执行过:租约已摘,避免每轮重复检查
        continue
      }
      for (const list of processingLists) await conn.lrem(list, 1, raw)
      await conn.multi().lrem(PENDING_KEY, 1, raw).lpush(PENDING_KEY, raw).exec()
      reclaimed.push(taskId)
    }
    if (reclaimed.length) this.logger.warn(`回收僵尸任务: ${reclaimed.join(', ')}`)
    return reclaimed
  }

  /** worker 心跳,供 /api/tasks/stats 展示在线 worker 数 */
  async heartbeat(workerId: string, note?: string): Promise<void> {
    const conn = this.client('cmd')
    await conn.set(workerKey(workerId), note ?? new Date().toISOString(), 'EX', WORKER_TTL_SECONDS)
  }

  // ---------- 进度事件 ----------

  async publish(event: TaskEvent): Promise<void> {
    const conn = this.client('cmd')
    const payload = JSON.stringify(event)
    // 注意:hset 必须用「字段, 值」显式展开,不能传对象 —— 在 pipeline/multi 链里
    // 对象写法会让命令入队即报错,EXEC 时抛 EXECABORT 并丢弃整个事务,进度事件静默
    // 丢失(SSE 只剩首帧快照,前端看起来就是任务不动)。
    // 用 pipeline 而非 multi:进度推送不要求原子性,单条命令失败不该拖垮整批。
    await conn
      .pipeline()
      .hset(
        stateKey(event.taskId),
        'status',
        event.status,
        'stage',
        event.stage ?? '',
        'progress',
        String(event.progress),
        'message',
        event.message ?? '',
        'at',
        event.at,
      )
      .expire(stateKey(event.taskId), STATE_TTL_SECONDS)
      .publish(channelKey(event.taskId), payload)
      .exec()
  }

  /** 迟到订阅者(SSE 连上时任务已推进)先拿一份快照 */
  async getState(taskId: number): Promise<TaskEvent | null> {
    const conn = this.client('cmd')
    const h = await conn.hgetall(stateKey(taskId))
    if (!h || !h.status) return null
    return {
      taskId,
      status: h.status,
      stage: h.stage || null,
      progress: Number(h.progress || 0),
      message: h.message || null,
      at: h.at || new Date().toISOString(),
    }
  }

  /** 订阅某任务的进度事件;返回取消订阅函数(SSE 断开时必须调用,否则连接泄漏) */
  async subscribe(taskId: number, listener: Listener): Promise<() => void> {
    const set = this.listeners.get(taskId) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(taskId, set)
    await this.ensureSubscriber()

    return () => {
      const current = this.listeners.get(taskId)
      if (!current) return
      current.delete(listener)
      if (current.size === 0) {
        this.listeners.delete(taskId)
        void this.sub?.unsubscribe(channelKey(taskId)).catch(() => undefined)
      }
    }
  }

  private async ensureSubscriber(): Promise<void> {
    if (!this.sub) {
      this.sub = new Redis(this.url, { maxRetriesPerRequest: null })
      this.sub.on('error', (e) => this.logger.warn(`Redis 订阅连接异常: ${e.message}`))
      this.sub.on('message', (channel: string, message: string) => {
        const match = /^seogeo:task:(\d+):events$/.exec(channel)
        if (!match) return
        const taskId = Number(match[1])
        const set = this.listeners.get(taskId)
        if (!set || set.size === 0) return
        let event: TaskEvent
        try {
          event = JSON.parse(message) as TaskEvent
        } catch {
          return
        }
        for (const fn of set) {
          try {
            fn(event)
          } catch (e) {
            this.logger.warn(`进度事件回调异常: ${e}`)
          }
        }
      })
    }
    if (!this.subReady) {
      this.subReady = new Promise<void>((resolve) => {
        const conn = this.sub as Redis
        if (conn.status === 'ready') return resolve()
        conn.once('ready', () => resolve())
      })
    }
    await this.subReady
    // message 事件只在订阅过的频道上触发,重复 subscribe 同一频道是幂等的
    for (const taskId of this.listeners.keys()) {
      await this.sub.subscribe(channelKey(taskId))
    }
  }

  // ---------- 运维观测(PRD 11 可观测性) ----------

  async stats(): Promise<{
    pending: number
    processing: number
    workers: string[]
    replicas: Record<string, number>
  }> {
    const conn = this.client('cmd')
    const [pending, processingLists, workerKeys] = await Promise.all([
      conn.llen(PENDING_KEY),
      conn.keys('seogeo:q:ai:processing:*'),
      conn.keys('seogeo:worker:*'),
    ])
    let processing = 0
    const replicas: Record<string, number> = {}
    for (const list of processingLists) {
      const n = await conn.llen(list)
      processing += n
      replicas[list.replace('seogeo:q:ai:processing:', '')] = n
    }
    const workers = workerKeys.map((k) => k.replace('seogeo:worker:', '')).sort()
    return { pending, processing, workers, replicas }
  }

  async onModuleDestroy(): Promise<void> {
    const conns = [this.cmd, ...this.blocking.values(), this.sub].filter(Boolean) as Redis[]
    await Promise.all(
      // quit 会等阻塞命令返回,最长等一个 timeout;失败则强制断开
      conns.map((c) => c.quit().catch(() => c.disconnect())),
    )
    this.cmd = null
    this.blocking.clear()
    this.sub = null
    this.subReady = null
  }
}
