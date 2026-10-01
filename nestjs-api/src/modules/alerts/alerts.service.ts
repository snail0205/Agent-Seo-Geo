import { Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { MoreThan, Repository } from 'typeorm'
import { AiTask, Article, CmsSite, ModelConfig } from '../../entities'
import { QueueService } from '../../common/queue.service'
import { secretKeyMissingHint, secretKeySource, secretStorageMode } from '../../common/secret-box'

/**
 * 告警聚合(PRD 8.3「Ollama 服务不可用:记录告警」+ PRD 11「可观测性」)。
 *
 * 为什么要有这一层:此前系统把"告警"实现成了各处的 logger.warn —— 工程师看不见、
 * 运营更看不见。前端导航里那个 Alerts 入口一直是个死链,正是因为后端根本没有
 * "当前有什么需要人处理"的接口。
 *
 * 这里刻意**不引入新的存储**:所有条目都是从既有事实(ai_tasks / articles /
 * model_configs / cms_sites / 队列水位 / AI 服务健康)现算出来的。这样不会出现
 * "告警表和真实状态不一致"这种更糟的情况 —— 告警的价值在于它永远可信。
 *
 * 阈值都写成了具名常量并在返回值里回传,前端因此可以显示"实测值 / 阈值"，
 * 而不是只丢一个红点让人猜。
 */

/** 24 小时内失败率超过该比例(且样本足够)才告警,避免偶发单次失败就报红 */
const FAILURE_RATE_THRESHOLD = 20
const FAILURE_RATE_MIN_SAMPLES = 5
/** 队列积压告警阈值 */
const QUEUE_BACKLOG_THRESHOLD = 50
/** 可信度低于该值视为低可信度(与 common/ai-disclosure.ts 的阈值保持一致) */
const LOW_CONFIDENCE_THRESHOLD = 60

export type AlertLevel = 'critical' | 'warning' | 'info'

export interface AlertItem {
  /** 机器可读的稳定标识,前端据此做图标/跳转 */
  code: string
  level: AlertLevel
  title: string
  detail: string
  scope: 'global' | 'project'
  /** 实测值(有的话) */
  metric?: number | string | null
  /** 触发阈值(有的话) */
  threshold?: number | string | null
  /** 建议动作,直接展示给运营 */
  action?: string
  /**
   * 巡检正常项的汇报(如「凭证加密正常」)。
   *
   * 这类条目要能被看到(否则运维只能去翻启动日志),但它不是「待办」——
   * 计入 level/total/counts 会让整页永远停在 info、前端「正常」态永远不可达。
   * 因此保留在 alerts 里展示,但不参与整体状态口径。
   */
  informational?: boolean
}

const LEVEL_WEIGHT: Record<AlertLevel, number> = { critical: 0, warning: 1, info: 2 }

@Injectable()
export class AlertsService {
  private readonly logger = new Logger(AlertsService.name)

  constructor(
    @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
    @InjectRepository(Article) private readonly articles: Repository<Article>,
    @InjectRepository(ModelConfig) private readonly modelConfigs: Repository<ModelConfig>,
    @InjectRepository(CmsSite) private readonly cmsSites: Repository<CmsSite>,
    private readonly queue: QueueService,
  ) {}

  async list(projectId?: number) {
    // 各来源互不依赖(各自是独立的 DB 查询 / HTTP 探测),并发取:页面时延等于最慢的
    // 一个来源,而不是五者之和。健康探测单个就有 3s 超时,串行时一个坏实例就拖满整页。
    const sources: Array<[string, () => Promise<AlertItem[]>]> = [
      ['secret', () => this.secretAlerts()],
      ['ai-service', () => this.aiServiceAlerts()],
      ['queue', () => this.queueAlerts()],
      ['tasks', () => this.taskAlerts()],
    ]
    if (projectId) sources.push(['project', () => this.projectAlerts(projectId)])

    const alerts = (await Promise.all(sources.map(([name, fn]) => this.collect(name, fn)))).flat()

    alerts.sort((a, b) => LEVEL_WEIGHT[a.level] - LEVEL_WEIGHT[b.level] || a.code.localeCompare(b.code))

    // 「巡检正常」类条目只作展示,不参与整体状态:否则有它在,level 永远是 info。
    const actionable = alerts.filter((a) => !a.informational)
    const counts = {
      critical: actionable.filter((a) => a.level === 'critical').length,
      warning: actionable.filter((a) => a.level === 'warning').length,
      info: actionable.filter((a) => a.level === 'info').length,
    }
    return {
      generatedAt: new Date().toISOString(),
      level: counts.critical > 0 ? 'critical' : counts.warning > 0 ? 'warning' : counts.info > 0 ? 'info' : 'ok',
      projectId: projectId ?? null,
      counts,
      total: actionable.length,
      thresholds: {
        failureRatePct: FAILURE_RATE_THRESHOLD,
        failureRateMinSamples: FAILURE_RATE_MIN_SAMPLES,
        queueBacklog: QUEUE_BACKLOG_THRESHOLD,
        lowConfidence: LOW_CONFIDENCE_THRESHOLD,
      },
      alerts,
    }
  }

  /** 单来源采集。失败只降级该来源(返回空),绝不让整页告警变成 500 —— 那等于"监控挂了就什么都监控不到"。 */
  private async collect(name: string, fn: () => Promise<AlertItem[]>): Promise<AlertItem[]> {
    try {
      return await fn()
    } catch (e) {
      this.logger.warn(`告警来源 ${name} 采集失败: ${e instanceof Error ? e.message : e}`)
      return []
    }
  }

  // ---------- 凭据加密状态(PRD 11) ----------

  private async secretAlerts(): Promise<AlertItem[]> {
    const out: AlertItem[] = []
    if (secretStorageMode() === 'plaintext') {
      out.push({
        code: 'secret_key_missing',
        level: 'critical',
        title: '未配置凭证加密密钥',
        detail: secretKeyMissingHint(),
        scope: 'global',
        action: '设置 SECRET_KEY(openssl rand -base64 32)后重启服务,存量明文凭证会自动加密迁移',
      })
    }
    const [plainModels, plainSites] = await Promise.all([
      this.modelConfigs
        .createQueryBuilder('m')
        .where('m.api_key IS NOT NULL')
        .andWhere("m.api_key NOT LIKE 'enc:v1:%'")
        .getCount(),
      this.cmsSites
        .createQueryBuilder('s')
        .where('s.secret_cipher IS NOT NULL')
        .andWhere("s.secret_cipher NOT LIKE 'enc:v1:%'")
        .getCount(),
    ])
    if (plainModels > 0) {
      out.push({
        code: 'model_key_plaintext',
        level: 'warning',
        title: '仍有模型密钥以明文存在库中',
        detail:
          '这些行是加密收紧之前写入的,启动时应已自动迁移;仍有残留说明迁移失败(通常是密钥不匹配),' +
          '它们一旦随数据库泄露即可被直接使用。',
        scope: 'global',
        metric: plainModels,
        threshold: 0,
        action: '确认 SECRET_KEY 与写入时一致,然后重启 BFF 触发迁移',
      })
    }
    if (plainSites > 0) {
      out.push({
        code: 'cms_secret_plaintext',
        level: 'warning',
        title: '仍有站点凭证以明文存在库中',
        detail: 'WordPress 应用密码 / webhook 令牌未加密,泄露即可被用来往用户站点发内容。',
        scope: 'global',
        metric: plainSites,
        threshold: 0,
        action: '确认 SECRET_KEY 后重启 BFF 触发迁移',
      })
    }
    if (secretStorageMode() === 'encrypted' && out.length === 0) {
      out.push({
        code: 'secret_ok',
        level: 'info',
        title: '凭证加密正常',
        detail: `密钥来自 ${secretKeySource()},全部站点与模型凭证均以 AES-256-GCM 密文存储。`,
        scope: 'global',
        // 汇报项而非待办:展示出来,但别把整页从「正常」拽到「提示」
        informational: true,
      })
    }
    return out
  }

  // ---------- AI 服务与模型链路(PRD 8.3) ----------

  private async aiServiceAlerts(): Promise<AlertItem[]> {
    const out: AlertItem[] = []
    const bases = (process.env.AI_SERVICE_URL || 'http://localhost:8000')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)

    const probes = await Promise.all(bases.map((b) => this.probeHealth(b)))
    const down = probes.filter((p) => !p.ok)
    if (down.length === bases.length && bases.length > 0) {
      out.push({
        code: 'ai_service_down',
        level: 'critical',
        title: 'AI 服务全部不可达',
        detail: `已尝试 ${bases.length} 个实例:${down.map((d) => `${d.base}(${d.error})`).join(' ; ')}。生成、审计、检索等全部 AI 能力不可用。`,
        scope: 'global',
        metric: `${down.length}/${bases.length}`,
        threshold: '0 个不可达',
        action: '检查 ai-service 进程与 AI_SERVICE_URL',
      })
    } else if (down.length > 0) {
      out.push({
        code: 'ai_service_partial_down',
        level: 'warning',
        title: '部分 AI 实例不可达',
        detail: `不可达:${down.map((d) => d.base).join(', ')};存活实例仍在承接请求(轮询会自动跳过坏的实例)。`,
        scope: 'global',
        metric: `${down.length}/${bases.length}`,
        action: '恢复挂掉的实例;若为计划内下线可忽略',
      })
    }

    // SERP 熔断:PRD 8.3「检索为空允许降级生成」的前提是运维知道自己在降级。
    // 必须遍历全部实例并逐个取熔断状态 —— 只看第一个(probes.find)时,多实例下
    // 前位实例正常、后位实例已熔断的场景会被静默盖掉。只统计真正上报了熔断状态的实例,
    // 不可达的实例由上面的 ai_service_* 告警负责,不该混进熔断比例里。
    const reported = probes.filter((p) => p.breaker)
    const openBreakers = probes.filter((p) => (p.breaker as { state?: string } | undefined)?.state === 'open')
    if (openBreakers.length > 0) {
      const worstFailures = openBreakers.reduce(
        (max, p) => Math.max(max, Number((p.breaker as { failures?: number })?.failures ?? 0)),
        0,
      )
      out.push({
        code: 'serp_breaker_open',
        level: 'warning',
        title: 'SERP 采集已熔断',
        detail:
          openBreakers.length === 1
            ? `实例 ${openBreakers[0].base} 的 SearXNG 连续失败后进入熔断(${worstFailures} 次),该实例上的关键词扩展正在降级为纯模型生成 —— 结果缺少真实搜索依据。`
            : `${openBreakers.length}/${reported.length} 个可达实例的 SearXNG 已熔断(最多连续失败 ${worstFailures} 次),这些实例上的关键词扩展正在降级为纯模型生成 —— 结果缺少真实搜索依据。`,
        scope: 'global',
        metric: `${openBreakers.length}/${reported.length}`,
        action: '检查 docker compose 里的 searxng 服务',
      })
    }

    // 模型回退:PRD 8.3 的兜底路径被真实触发过
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const fallbackTasks = await this.tasks
      .createQueryBuilder('t')
      .where('t.created_at > :since', { since })
      .andWhere('t.fallback_count > 0')
      .getCount()
    if (fallbackTasks > 0) {
      out.push({
        code: 'model_fallback',
        level: 'warning',
        title: '近 24 小时发生模型回退',
        detail: `${fallbackTasks} 个任务在主模型不可用时切换到了外部 Provider(PRD 8.3 兜底)。结果仍可用,但质量与成本口径已经变了。`,
        scope: 'global',
        metric: fallbackTasks,
        threshold: 0,
        action: '确认主模型(Ollama)是否可用;回退任务的可信度已被扣分',
      })
    }
    return out
  }

  private async probeHealth(
    base: string,
  ): Promise<{ base: string; ok: boolean; error?: string; breaker?: any }> {
    try {
      const res = await fetch(`${base.replace(/\/+$/, '')}/healthz`, {
        signal: AbortSignal.timeout(3000),
      })
      if (!res.ok) return { base, ok: false, error: `HTTP ${res.status}` }
      const body = (await res.json()) as { dependencies?: { serp_breaker?: unknown } }
      return { base, ok: true, breaker: body?.dependencies?.serp_breaker }
    } catch (e) {
      return { base, ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  }

  // ---------- 队列水位(PRD 11) ----------

  private async queueAlerts(): Promise<AlertItem[]> {
    const out: AlertItem[] = []
    let stats: Awaited<ReturnType<QueueService['stats']>>
    try {
      stats = await this.queue.stats()
    } catch (e) {
      out.push({
        code: 'queue_unavailable',
        level: 'critical',
        title: '任务队列不可用',
        detail: `Redis 读写失败:${e instanceof Error ? e.message : e}。异步任务无法入队,长耗时入口(生成/审计/检索)会直接报 503。`,
        scope: 'global',
        action: '检查 REDIS_URL 与 Redis 进程',
      })
      return out
    }

    const pending = Number((stats as any)?.pending ?? 0)
    if (pending > QUEUE_BACKLOG_THRESHOLD) {
      out.push({
        code: 'queue_backlog',
        level: 'warning',
        title: '任务队列积压',
        detail: `待执行任务 ${pending} 个,超过阈值 ${QUEUE_BACKLOG_THRESHOLD}。用户提交后等待时间会明显变长。`,
        scope: 'global',
        metric: pending,
        threshold: QUEUE_BACKLOG_THRESHOLD,
        action: '增加 worker 实例(不同 WORKER_ID)或提高 WORKER_CONCURRENCY',
      })
    }
    const workers = Number((stats as any)?.workers?.length ?? 0)
    if (pending > 0 && workers === 0) {
      out.push({
        code: 'no_worker',
        level: 'critical',
        title: '没有在线的 worker',
        detail: `队列里有 ${pending} 个任务,但没有任何 worker 心跳。这些任务会一直停在"排队中"。`,
        scope: 'global',
        metric: workers,
        threshold: '>= 1',
        action: '启动 worker(npm run start:worker 或 docker compose up -d worker)',
      })
    }
    return out
  }

  // ---------- 任务健康度与人工门积压(PRD 7.4 / 11) ----------

  private async taskAlerts(): Promise<AlertItem[]> {
    const out: AlertItem[] = []
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000)

    const [failed, done, pendingReview] = await Promise.all([
      this.tasks.count({ where: { status: 'failed', createdAt: MoreThan(since) } }),
      this.tasks.count({ where: { status: 'completed', createdAt: MoreThan(since) } }),
      this.tasks.count({ where: { status: 'pending_review' } }),
    ])

    const samples = failed + done
    const rate = samples === 0 ? 0 : Math.round((failed / samples) * 1000) / 10
    if (samples >= FAILURE_RATE_MIN_SAMPLES && rate >= FAILURE_RATE_THRESHOLD) {
      out.push({
        code: 'task_failure_rate',
        level: 'warning',
        title: '任务失败率偏高',
        detail: `近 24 小时完成 ${done} 个、失败 ${failed} 个。失败任务可在任务中心按状态筛选查看原因。`,
        scope: 'global',
        metric: `${rate}%`,
        threshold: `${FAILURE_RATE_THRESHOLD}%`,
        action: '按 task_type 排查:模型超时、素材库为空、抓取被拒是最常见的三类',
      })
    }

    if (pendingReview > 0) {
      out.push({
        code: 'pending_review',
        level: 'info',
        title: '有待人工审核的内容',
        detail: `${pendingReview} 个生成任务卡在人工审核门(SEO 自检分低于 80 会自动转人工)。`,
        scope: 'global',
        metric: pendingReview,
        action: '在任务中心对待审核任务执行 通过 / 回退 / 驳回',
      })
    }
    return out
  }

  // ---------- 项目维度:大纲门、低可信度、披露缺口 ----------

  private async projectAlerts(projectId: number): Promise<AlertItem[]> {
    const out: AlertItem[] = []

    const outlines = await this.articles.count({
      where: { project: { id: projectId }, status: 'outline_review' },
    })
    if (outlines > 0) {
      out.push({
        code: 'outline_waiting',
        level: 'info',
        title: '大纲等待人工确认',
        detail: `${outlines} 篇大纲已落库但未确认。确认之后才会进入正文生成(PRD 7.4 人工审核门)。`,
        scope: 'project',
        metric: outlines,
        action: '在文章库确认大纲,或回退后重做大纲',
      })
    }

    const lowConfidence = await this.articles
      .createQueryBuilder('a')
      .where('a.project_id = :projectId', { projectId })
      .andWhere('a.confidence IS NOT NULL')
      .andWhere('a.confidence <= :threshold', { threshold: LOW_CONFIDENCE_THRESHOLD })
      .andWhere("a.status NOT IN ('approved', 'published')")
      .getCount()
    if (lowConfidence > 0) {
      out.push({
        code: 'low_confidence_unreviewed',
        level: 'warning',
        title: '低可信度内容尚未处理',
        detail: `${lowConfidence} 篇内容的生成依据不足(素材库未命中 / 阶段降级 / 模型回退),且还没通过人工审核。`,
        scope: 'project',
        metric: lowConfidence,
        threshold: `confidence <= ${LOW_CONFIDENCE_THRESHOLD}`,
        action: '补齐素材库后重写,或人工核实并在文章库修正可信度',
      })
    }

    const undisclosed = await this.articles
      .createQueryBuilder('a')
      .where('a.project_id = :projectId', { projectId })
      .andWhere('a.ai_generated = true')
      .andWhere('a.published_at IS NOT NULL')
      .andWhere("(a.ai_disclosure IS NULL OR a.ai_disclosure = 'none')")
      .getCount()
    if (undisclosed > 0) {
      out.push({
        code: 'disclosure_missing',
        level: 'warning',
        title: '已发布的 AI 内容缺少披露标记',
        detail: `${undisclosed} 篇已发布的 AI 生成内容没有可核对的披露记录(PRD 11 合规:内容结果需支持 AI 辅助标记)。`,
        scope: 'project',
        metric: undisclosed,
        threshold: 0,
        action: '在文章库重新发布以注入披露标记,或在站点配置里开启披露策略',
      })
    }
    return out
  }
}
