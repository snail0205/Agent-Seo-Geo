"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var AlertsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AlertsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const queue_service_1 = require("../../common/queue.service");
const secret_box_1 = require("../../common/secret-box");
const FAILURE_RATE_THRESHOLD = 20;
const FAILURE_RATE_MIN_SAMPLES = 5;
const QUEUE_BACKLOG_THRESHOLD = 50;
const LOW_CONFIDENCE_THRESHOLD = 60;
const LEVEL_WEIGHT = { critical: 0, warning: 1, info: 2 };
let AlertsService = AlertsService_1 = class AlertsService {
    constructor(tasks, articles, modelConfigs, cmsSites, queue) {
        this.tasks = tasks;
        this.articles = articles;
        this.modelConfigs = modelConfigs;
        this.cmsSites = cmsSites;
        this.queue = queue;
        this.logger = new common_1.Logger(AlertsService_1.name);
    }
    async list(projectId) {
        const sources = [
            ['secret', () => this.secretAlerts()],
            ['ai-service', () => this.aiServiceAlerts()],
            ['queue', () => this.queueAlerts()],
            ['tasks', () => this.taskAlerts()],
        ];
        if (projectId)
            sources.push(['project', () => this.projectAlerts(projectId)]);
        const alerts = (await Promise.all(sources.map(([name, fn]) => this.collect(name, fn)))).flat();
        alerts.sort((a, b) => LEVEL_WEIGHT[a.level] - LEVEL_WEIGHT[b.level] || a.code.localeCompare(b.code));
        const actionable = alerts.filter((a) => !a.informational);
        const counts = {
            critical: actionable.filter((a) => a.level === 'critical').length,
            warning: actionable.filter((a) => a.level === 'warning').length,
            info: actionable.filter((a) => a.level === 'info').length,
        };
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
        };
    }
    async collect(name, fn) {
        try {
            return await fn();
        }
        catch (e) {
            this.logger.warn(`告警来源 ${name} 采集失败: ${e instanceof Error ? e.message : e}`);
            return [];
        }
    }
    async secretAlerts() {
        const out = [];
        if ((0, secret_box_1.secretStorageMode)() === 'plaintext') {
            out.push({
                code: 'secret_key_missing',
                level: 'critical',
                title: '未配置凭证加密密钥',
                detail: (0, secret_box_1.secretKeyMissingHint)(),
                scope: 'global',
                action: '设置 SECRET_KEY(openssl rand -base64 32)后重启服务,存量明文凭证会自动加密迁移',
            });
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
        ]);
        if (plainModels > 0) {
            out.push({
                code: 'model_key_plaintext',
                level: 'warning',
                title: '仍有模型密钥以明文存在库中',
                detail: '这些行是加密收紧之前写入的,启动时应已自动迁移;仍有残留说明迁移失败(通常是密钥不匹配),' +
                    '它们一旦随数据库泄露即可被直接使用。',
                scope: 'global',
                metric: plainModels,
                threshold: 0,
                action: '确认 SECRET_KEY 与写入时一致,然后重启 BFF 触发迁移',
            });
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
            });
        }
        if ((0, secret_box_1.secretStorageMode)() === 'encrypted' && out.length === 0) {
            out.push({
                code: 'secret_ok',
                level: 'info',
                title: '凭证加密正常',
                detail: `密钥来自 ${(0, secret_box_1.secretKeySource)()},全部站点与模型凭证均以 AES-256-GCM 密文存储。`,
                scope: 'global',
                informational: true,
            });
        }
        return out;
    }
    async aiServiceAlerts() {
        const out = [];
        const bases = (process.env.AI_SERVICE_URL || 'http://localhost:8000')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        const probes = await Promise.all(bases.map((b) => this.probeHealth(b)));
        const down = probes.filter((p) => !p.ok);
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
            });
        }
        else if (down.length > 0) {
            out.push({
                code: 'ai_service_partial_down',
                level: 'warning',
                title: '部分 AI 实例不可达',
                detail: `不可达:${down.map((d) => d.base).join(', ')};存活实例仍在承接请求(轮询会自动跳过坏的实例)。`,
                scope: 'global',
                metric: `${down.length}/${bases.length}`,
                action: '恢复挂掉的实例;若为计划内下线可忽略',
            });
        }
        const reported = probes.filter((p) => p.breaker);
        const openBreakers = probes.filter((p) => p.breaker?.state === 'open');
        if (openBreakers.length > 0) {
            const worstFailures = openBreakers.reduce((max, p) => Math.max(max, Number(p.breaker?.failures ?? 0)), 0);
            out.push({
                code: 'serp_breaker_open',
                level: 'warning',
                title: 'SERP 采集已熔断',
                detail: openBreakers.length === 1
                    ? `实例 ${openBreakers[0].base} 的 SearXNG 连续失败后进入熔断(${worstFailures} 次),该实例上的关键词扩展正在降级为纯模型生成 —— 结果缺少真实搜索依据。`
                    : `${openBreakers.length}/${reported.length} 个可达实例的 SearXNG 已熔断(最多连续失败 ${worstFailures} 次),这些实例上的关键词扩展正在降级为纯模型生成 —— 结果缺少真实搜索依据。`,
                scope: 'global',
                metric: `${openBreakers.length}/${reported.length}`,
                action: '检查 docker compose 里的 searxng 服务',
            });
        }
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const fallbackTasks = await this.tasks
            .createQueryBuilder('t')
            .where('t.created_at > :since', { since })
            .andWhere('t.fallback_count > 0')
            .getCount();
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
            });
        }
        return out;
    }
    async probeHealth(base) {
        try {
            const res = await fetch(`${base.replace(/\/+$/, '')}/healthz`, {
                signal: AbortSignal.timeout(3000),
            });
            if (!res.ok)
                return { base, ok: false, error: `HTTP ${res.status}` };
            const body = (await res.json());
            return { base, ok: true, breaker: body?.dependencies?.serp_breaker };
        }
        catch (e) {
            return { base, ok: false, error: e instanceof Error ? e.message : String(e) };
        }
    }
    async queueAlerts() {
        const out = [];
        let stats;
        try {
            stats = await this.queue.stats();
        }
        catch (e) {
            out.push({
                code: 'queue_unavailable',
                level: 'critical',
                title: '任务队列不可用',
                detail: `Redis 读写失败:${e instanceof Error ? e.message : e}。异步任务无法入队,长耗时入口(生成/审计/检索)会直接报 503。`,
                scope: 'global',
                action: '检查 REDIS_URL 与 Redis 进程',
            });
            return out;
        }
        const pending = Number(stats?.pending ?? 0);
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
            });
        }
        const workers = Number(stats?.workers?.length ?? 0);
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
            });
        }
        return out;
    }
    async taskAlerts() {
        const out = [];
        const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
        const [failed, done, pendingReview] = await Promise.all([
            this.tasks.count({ where: { status: 'failed', createdAt: (0, typeorm_2.MoreThan)(since) } }),
            this.tasks.count({ where: { status: 'completed', createdAt: (0, typeorm_2.MoreThan)(since) } }),
            this.tasks.count({ where: { status: 'pending_review' } }),
        ]);
        const samples = failed + done;
        const rate = samples === 0 ? 0 : Math.round((failed / samples) * 1000) / 10;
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
            });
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
            });
        }
        return out;
    }
    async projectAlerts(projectId) {
        const out = [];
        const outlines = await this.articles.count({
            where: { project: { id: projectId }, status: 'outline_review' },
        });
        if (outlines > 0) {
            out.push({
                code: 'outline_waiting',
                level: 'info',
                title: '大纲等待人工确认',
                detail: `${outlines} 篇大纲已落库但未确认。确认之后才会进入正文生成(PRD 7.4 人工审核门)。`,
                scope: 'project',
                metric: outlines,
                action: '在文章库确认大纲,或回退后重做大纲',
            });
        }
        const lowConfidence = await this.articles
            .createQueryBuilder('a')
            .where('a.project_id = :projectId', { projectId })
            .andWhere('a.confidence IS NOT NULL')
            .andWhere('a.confidence <= :threshold', { threshold: LOW_CONFIDENCE_THRESHOLD })
            .andWhere("a.status NOT IN ('approved', 'published')")
            .getCount();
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
            });
        }
        const undisclosed = await this.articles
            .createQueryBuilder('a')
            .where('a.project_id = :projectId', { projectId })
            .andWhere('a.ai_generated = true')
            .andWhere('a.published_at IS NOT NULL')
            .andWhere("(a.ai_disclosure IS NULL OR a.ai_disclosure = 'none')")
            .getCount();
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
            });
        }
        return out;
    }
};
exports.AlertsService = AlertsService;
exports.AlertsService = AlertsService = AlertsService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.AiTask)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.Article)),
    __param(2, (0, typeorm_1.InjectRepository)(entities_1.ModelConfig)),
    __param(3, (0, typeorm_1.InjectRepository)(entities_1.CmsSite)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository,
        queue_service_1.QueueService])
], AlertsService);
//# sourceMappingURL=alerts.service.js.map