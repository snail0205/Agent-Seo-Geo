import { useCallback, useEffect, useRef, useState } from "react"
import { Bar, BarChart, Cell, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis,} from "recharts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { ChevronDown, ChevronUp, Loader2, Wand2 } from "lucide-react"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api"
import { isTerminalStatus, useTaskStream } from "@/lib/task-stream"
import { useProject } from "@/lib/project"

interface AuditIssue {
    type: string
    severity: "high" | "medium" | "low"
    message: string
    suggestion: string
}

/** 页面渲染用的视图模型。同步路径曾直接返回这些字段,现在由「任务 + 报告」两段式拼出来 */
interface AuditResult {
    taskId: number
    reportId: number
    url: string | null
    score: number
    geoScore: number | null
    categoryScores: Record<string, number>
    issues: AuditIssue[]
    suggestions: string[]
    latencyMs: number | null
}

/** POST /api/audits(async: true) 的返回:只入队,不等结果 */
interface AuditEnqueueResult {
    taskId: number
    taskType: string
    taskTypeLabel: string
    status: string
    queuePosition: number
    streamUrl: string
}

/** POST /api/audits/sitemap 里每个 sitemap 文件的读取结果(读失败也带回来,不静默丢) */
interface SitemapFetchedFile {
    url: string
    urls: number
    kind: "urlset" | "index" | "unknown"
    error?: string
}

/** POST /api/audits/sitemap 的返回:站点声明的 sitemap 与去重后的页面 URL */
interface SitemapDiscovery {
    origin: string
    declared: string[]
    fetched: SitemapFetchedFile[]
    urls: string[]
    truncated: boolean
    /** false = robots.txt 没声明,后端退回 /sitemap.xml 取到的 */
    fromRobots: boolean
}

/** GET /api/tasks/:id 里本次用到的字段 */
interface AuditTaskRow {
    id: number
    status: string
    stage: string | null
    progress: number
    errorMessage: string | null
    durationMs: number | null
    outputJson: Record<string, unknown> | null
}

/** GET /api/audits/:id 的审计报告行 */
interface AuditReportRow {
    id: number
    url: string | null
    score: number
    geoScore: number | null
    resultJson: Record<string, unknown> | null
}

interface RewriteSuggestion {
    category: string
    target: string
    issue: string
    current: string
    recommendation: string
    reason: string
}

interface RewriteResult {
    taskId: number
    suggestions: RewriteSuggestion[]
    model?: string | null
    provider?: string | null
    latencyMs?: number
    modelError?: string | null
    auditScore?: number | null
    issueCount?: number
}

const CATEGORY_LABELS: Record<string, string> = {
    h1: "H1",
    hierarchy: "标题层级",
    title: "Meta 标题",
    description: "Meta 描述",
    images: "图片 Alt",
    schema: "Schema",
    keyword: "关键词",
    length: "正文长度",
}

const SEVERITY_META: Record<string, { label: string; badge: string }> = {
    high: { label: "严重", badge: "bg-red-100 text-red-700" },
    medium: { label: "中等", badge: "bg-amber-100 text-amber-700" },
    low: { label: "轻微", badge: "bg-slate-100 text-slate-600" },
}

const REWRITE_CATEGORY_LABELS: Record<string, string> = {
    title: "标题",
    meta: "Meta 描述",
    h1: "H1",
    hierarchy: "标题层级",
    paragraph: "正文段落",
    keyword: "关键词",
    schema: "结构化数据",
    alt: "图片 Alt",
    length: "正文长度",
    general: "综合",
}

function scoreColor(score: number) {
    if (score >= 80) return "text-green-600"
    if (score >= 60) return "text-amber-600"
    return "text-red-600"
}

/** 一次要多少个 URL:200 是个"翻得完"的量,够不够由后端的 truncated 明说,不在这里猜 */
const SITEMAP_URL_LIMIT = 200

/** 批量入队一次最多几条:串行 await,条数太大等于把用户按在这一页干等 */
const SITEMAP_BATCH_MAX = 20

/**
 * 只留站点根,path/query/hash 一律丢掉 —— 这个接口要的是"站点",不是某一页。
 * 用户手打 example.com 这类缺协议的地址时补 https(省一次白跑);真正非法的地址
 * 原样送后端,由后端回它的中文错误,本地再猜一遍只会和真实校验的说法对不上。
 */
function toOrigin(input: string): string {
    const raw = input.trim()
    if (!raw) return ""
    try {
      return new URL(raw).origin
    } catch {
      try {
        return new URL(`https://${raw}`).origin
      } catch {
        return raw
      }
    }
}

/** 任务阶段的中文名(未知阶段原样显示,不猜测语义) */
const AUDIT_STAGE_LABELS: Record<string, string> = {
    queued: "排队等待",
    starting: "启动",
    retry: "失败重试",
    scanning: "页面扫描",
    llm_call: "模型分析",
    done: "完成",
    failed: "失败",
    canceled: "已取消",
}

/**
 * 异步审计的结果回读:任务只给 report_id,报告里的 result_json 才装着
 * issues / suggestions / geo / categoryScores。字段读到什么就是什么,缺失即留空。
 */
function toAuditResult(task: AuditTaskRow, report: AuditReportRow): AuditResult {
    const result = report.resultJson ?? {}
    const issues = Array.isArray(result.issues) ? (result.issues as AuditIssue[]) : []
    const suggestions = Array.isArray(result.suggestions)
      ? result.suggestions.filter((s): s is string => typeof s === "string")
      : []
    const categoryScores: Record<string, number> = {}
    const rawScores = result.categoryScores
    if (rawScores && typeof rawScores === "object") {
      for (const [key, value] of Object.entries(rawScores as Record<string, unknown>)) {
        if (typeof value === "number") categoryScores[key] = value
      }
    }
    return {
      taskId: task.id,
      reportId: report.id,
      url: report.url,
      score: report.score,
      geoScore: report.geoScore,
      categoryScores,
      issues,
      suggestions,
      latencyMs: task.durationMs,
    }
}

 export default function SiteAudit() {
    const [url, setUrl] = useState("")
    const [keyword, setKeyword] = useState("")
    const [html, setHtml] = useState("")
    // 提交(入队)请求本身是否在飞
    const [submitting, setSubmitting] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [result, setResult] = useState<AuditResult | null>(null)
    // 异步任务句柄:提交成功后拿到,进度与结果都围绕它
    const [job, setJob] = useState<AuditEnqueueResult | null>(null)
    /** 任务终态(completed/failed/canceled/pending_review);null = 还没结束 */
    const [taskStatus, setTaskStatus] = useState<string | null>(null)
    /** 任务失败/结果回读失败的原因,直接展示后端给的原因 */
    const [resultError, setResultError] = useState<string | null>(null)
    const [rewriteLoading, setRewriteLoading] = useState(false)
    const [rewriteError, setRewriteError] = useState<string | null>(null)
    const [rewriteResult, setRewriteResult] = useState<RewriteResult | null>(null)
    const [rewriteCopiedIndex, setRewriteCopiedIndex] = useState<number | null>(null)
    /**
     * 从 sitemap 发现 URL:与单页审计各一套 loading/error —— 两个流程互不阻塞,
     * 共用一份状态的话"发现失败"会顺手把正在跑的审计错误条也改掉。
     */
    const [sitemapOpen, setSitemapOpen] = useState(false)
    const [sitemapUrl, setSitemapUrl] = useState("")
    const [sitemapLoading, setSitemapLoading] = useState(false)
    const [sitemapError, setSitemapError] = useState<string | null>(null)
    const [sitemapResult, setSitemapResult] = useState<SitemapDiscovery | null>(null)
    const [batchCount, setBatchCount] = useState(5)
    const [batchLoading, setBatchLoading] = useState(false)
    const [batchNote, setBatchNote] = useState<string | null>(null)
    const [batchError, setBatchError] = useState<string | null>(null)
    /** 列表里点「审计」后滚回审计表单(进度条在那张卡里),否则用户看不见这次提交去了哪 */
    const auditCardRef = useRef<HTMLDivElement>(null)

    const { currentProjectId } = useProject()

    /** 任务是否还在跑(提交完成 -> 终态之间) */
    const running = job != null && taskStatus == null

    /**
     * 只在终态时落结果:轮询与 SSE 都会调到这里,所以必须先判终态,
     * 否则一次轮询就会把还在跑的任务当成"没有报告"。
     */
    const finalize = useCallback(async (taskId: number) => {
      try {
        const task = await api<AuditTaskRow>(`/api/tasks/${taskId}`)
        if (!isTerminalStatus(task.status)) return
        if (task.status !== "completed") {
          setTaskStatus(task.status)
          setResultError(task.errorMessage ?? `任务已结束(${task.status}),没有产出审计报告`)
          return
        }
        const reportId = Number(task.outputJson?.report_id)
        if (!Number.isFinite(reportId) || reportId <= 0) {
          setTaskStatus("completed")
          setResultError("任务已完成,但任务记录里没有 report_id,无法回读报告")
          return
        }
        const report = await api<AuditReportRow>(`/api/audits/${reportId}`)
        setResult(toAuditResult(task, report))
        setResultError(null)
        setTaskStatus("completed")
      } catch (e) {
        setTaskStatus("failed")
        setResultError(e instanceof Error ? e.message : String(e))
      }
    }, [])

    /**
     * SSE 进度:阶段与百分比来自后端推送(PRD 4),不再用阻塞 spinner 表示"审计中"。
     * 终态帧直接触发结果回读(回调在事件回调里执行,不是渲染期同步 setState)。
     */
    const stream = useTaskStream(job?.taskId ?? null, running, (event) => {
      if (isTerminalStatus(event.status)) void finalize(event.taskId)
    })

    /**
     * 兜底轮询。
     *
     * 审计任务的终态是 worker 里直接 UPDATE ai_tasks 写下去的(没走 TaskProgressService.finish),
     * 因此不会向 Redis 广播终态事件 —— 只靠 SSE 会永远停在"执行中"。
     * 这里每 3 秒读一次任务行(finalize 内部先判终态),读到终态就回读结果;SSE 仍然负责阶段/百分比。
     */
    useEffect(() => {
      if (!job || taskStatus != null) return
      const timer = setInterval(() => {
        void finalize(job.taskId)
      }, 3000)
      return () => clearInterval(timer)
    }, [job, taskStatus, finalize])

    /**
     * override 只给 sitemap 列表用:URL 由调用方直接给出(刚 setUrl 的 state 在这个闭包里
     * 还是旧值,不能靠它),并强制忽略粘贴框 —— 否则 html 优先会审出"别人的内容",
     * 却挂着这条 URL 的名字。
     */
    async function handleAudit(override?: { url: string; ignoreHtml?: boolean }) {
      if (submitting || running) return
      const u = (override?.url ?? url).trim()
      const k = keyword.trim()
      const pastedHtml = override?.ignoreHtml ? "" : html.trim()
      if (!u && !pastedHtml) {
        setError("请填写 URL 或粘贴页面 HTML")
        return
      }
      setSubmitting(true)
      setError(null)
      setResultError(null)
      setResult(null)
      setTaskStatus(null)
      try {
        // async: true = 只入队,长页面抓取与审计交给 worker(PRD 4「长耗时任务统一异步化」)
        const queued = await api<AuditEnqueueResult>("/api/audits", {
          method: "POST",
          body: JSON.stringify({
            url: u || undefined,
            keyword: k || undefined,
            html: pastedHtml || undefined,
            project_id: currentProjectId ?? undefined,
            async: true,
          }),
        })
        setJob(queued)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
        setJob(null)
      } finally {
        setSubmitting(false)
      }
    }

    /** 展开面板:审计 URL 已有值时顺手预填站点地址;用户自己填过就不动他的内容 */
    function toggleSitemap() {
      if (!sitemapOpen && !sitemapUrl.trim() && url.trim()) setSitemapUrl(toOrigin(url))
      setSitemapOpen((open) => !open)
    }

    async function handleDiscoverSitemap() {
      if (sitemapLoading) return
      const target = toOrigin(sitemapUrl)
      if (!target) {
        setSitemapError("请填写站点地址,如 https://example.com")
        return
      }
      // project_id 是 ACL 的入参,缺了后端只会回一个笼统的拒绝,不如在这里说清楚
      if (currentProjectId == null) {
        setSitemapError("请先在顶部选择一个项目")
        return
      }
      setSitemapLoading(true)
      setSitemapError(null)
      setSitemapResult(null)
      setBatchNote(null)
      setBatchError(null)
      try {
        const data = await api<SitemapDiscovery>("/api/audits/sitemap", {
          method: "POST",
          body: JSON.stringify({ base_url: target, project_id: currentProjectId, limit: SITEMAP_URL_LIMIT }),
        })
        // 回填归一化后的 origin:让用户看到实际请求的是哪个站点,而不是他打的那串字
        setSitemapUrl(target)
        setSitemapResult(data)
      } catch (e) {
        setSitemapError(e instanceof Error ? e.message : String(e))
      } finally {
        setSitemapLoading(false)
      }
    }

    /**
     * 批量入队:逐条 await,不用并发 —— 并发只知道"这一批里有失败的",
     * 逐条串行才能在失败时指名道姓说清是哪条 URL 没进去。
     */
    async function handleBatchEnqueue() {
      const list = sitemapResult?.urls ?? []
      if (batchLoading || list.length === 0) return
      if (currentProjectId == null) {
        setBatchError("请先在顶部选择一个项目")
        return
      }
      const n = Math.min(batchCount, list.length)
      setBatchLoading(true)
      setBatchError(null)
      setBatchNote(null)
      let enqueued = 0
      let failure: string | null = null
      for (const target of list.slice(0, n)) {
        try {
          await api<AuditEnqueueResult>("/api/audits", {
            method: "POST",
            body: JSON.stringify({ url: target, project_id: currentProjectId, async: true }),
          })
          enqueued += 1
        } catch (e) {
          failure = `第 ${enqueued + 1} 条入队失败:${target} —— ${e instanceof Error ? e.message : String(e)}`
          break
        }
      }
      // 中断时也要报已经进去的条数,否则用户不知道要不要重来一遍(会重复入队)
      setBatchNote(`已入队 ${enqueued} 条审计任务,进度见「任务中心」`)
      if (failure) setBatchError(failure)
      setBatchLoading(false)
    }

    /** sitemap 列表里点「审计」:填回输入框 → 走同一条单页审计路径 → 滚回表单看进度 */
    function auditFromSitemap(target: string) {
      setUrl(target)
      auditCardRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })
      void handleAudit({ url: target, ignoreHtml: true })
    }

    async function handleRewrite() {
      if (rewriteLoading) return
      const u = url.trim()
      const k = keyword.trim()
      if (!u && !html.trim()) {
        setRewriteError("请填写 URL 或粘贴页面 HTML")
        return
      }
      setRewriteLoading(true)
      setRewriteError(null)
      setRewriteResult(null)
      try {
        const data = await api<RewriteResult>("/api/audits/rewrite", {
          method: "POST",
          body: JSON.stringify({
            url: u || undefined,
            keyword: k || undefined,
            html: html.trim(),
            project_id: currentProjectId ?? undefined,
          }),
        })
        setRewriteResult(data)
      } catch (e) {
        setRewriteError(e instanceof Error ? e.message : String(e))
      } finally {
        setRewriteLoading(false)
      }
    }

    function copySuggestion(index: number, text: string) {
      navigator.clipboard?.writeText(text).catch(() => {})
      setRewriteCopiedIndex(index)
      setTimeout(() => setRewriteCopiedIndex(null), 1500)
    }

    const radarData = result
      ? Object.entries(result.categoryScores).map(([key, value]) => ({
          category: CATEGORY_LABELS[key] ?? key,
          score: value,
        }))
      : []

    const severityData = result
      ? (["high", "medium", "low"] as const).map((s) => ({
          name: SEVERITY_META[s].label,
          count: result.issues.filter((i) => i.severity === s).length,
        }))
      : []

    // 读取失败的 sitemap 单独拎出来:静默丢掉会让人把"没读到"当成"站点就这么几个页面"
    const sitemapFailed = sitemapResult?.fetched.filter((f) => f.error) ?? []

    // 实时进度:终态后直接按 100% 展示,避免最后一帧停在中间百分比
    const liveEvent = stream.event
    const liveProgress = taskStatus === "completed" ? 100 : Math.min(100, Math.max(0, liveEvent?.progress ?? 0))
    const liveStage = liveEvent?.stage ?? null
    const liveStageText = liveStage ? AUDIT_STAGE_LABELS[liveStage] ?? liveStage : running ? "排队中" : "—"

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">站内 SEO 审计</h1>
          <p className="text-muted-foreground mt-1">
            输入 URL 或粘贴页面 HTML,自动检测 H 标签、Meta、图片 Alt、Schema 等结构问题
          </p>
        </div>

        <Card ref={auditCardRef}>
          <CardHeader>
            <CardTitle>审计目标</CardTitle>
            <CardDescription>
              提交后进入任务队列(异步执行),进度与阶段通过 SSE 实时推送;完成后自动回读审计报告。
              填写 URL 时自动抓取页面,粘贴 HTML 时优先使用 HTML,填写关键词会检测其是否出现在正文。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-3 flex-wrap">
              <Input
                placeholder="页面 URL,如 https://example.com/blog/xxx"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="max-w-md"
                disabled={submitting || running}
              />
              <Input
                placeholder="目标关键词(可选)"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                className="max-w-xs"
                disabled={submitting || running}
              />
            </div>
            <textarea
              placeholder="或直接粘贴页面 HTML(留空则按 URL 抓取)"
              value={html}
              onChange={(e) => setHtml(e.target.value)}
              rows={5}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm font-mono"
              disabled={submitting || running}
            />
            <div className="flex items-center gap-3">
              <Button onClick={() => void handleAudit()} disabled={submitting || running}>
                {submitting && <Loader2 className="mr-1 size-3.5 animate-spin" />}
                {running ? "已提交,审计中…" : "开始审计"}
              </Button>
              {error && <p className="text-red-600 text-sm">{error}</p>}
            </div>

            {/* 任务进度:阶段 + 百分比,来自 /api/tasks/:id/stream */}
            {job && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-medium text-slate-600">
                    审计任务 #{job.taskId} · {job.taskTypeLabel}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    入队位置 {job.queuePosition} · 进度流 {job.streamUrl}
                  </p>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-500",
                      running ? "bg-[#7E67F6]" : taskStatus === "completed" ? "bg-emerald-500" : "bg-red-500",
                    )}
                    style={{ width: `${liveProgress}%` }}
                  />
                </div>
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                  {running && <Loader2 className="size-3 animate-spin text-[#7E67F6]" />}
                  <span>阶段:{liveStageText}</span>
                  <span className="font-mono text-slate-400">{liveProgress}%</span>
                  {taskStatus && <span>任务状态:{taskStatus}</span>}
                  {liveEvent?.message && <span className="text-slate-400">{liveEvent.message}</span>}
                </p>
                {running && !stream.connected && (
                  <p className="text-[11px] text-slate-400">进度流未连接,正在按 3 秒间隔读取任务状态…</p>
                )}
                {stream.error && <p className="text-[11px] text-amber-600">{stream.error}</p>}
                {resultError && (
                  <p className="rounded-md bg-red-50 p-3 text-xs text-red-700 ring-1 ring-red-100">
                    失败原因:{resultError}
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* 从 sitemap 发现 URL:先拿到整站页面清单,再挑单条或批量送审计。
            默认收起,常规的"填 URL 直接审计"路径完全不受影响 */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>从 sitemap 发现 URL</CardTitle>
              <Button variant="outline" size="sm" onClick={toggleSitemap}>
                {sitemapOpen ? (
                  <ChevronUp className="mr-1 size-3.5" />
                ) : (
                  <ChevronDown className="mr-1 size-3.5" />
                )}
                {sitemapOpen ? "收起" : "展开"}
              </Button>
            </div>
            <CardDescription>
              读 robots.txt 里声明的 sitemap(没声明就退回 /sitemap.xml),一次列出站点页面;
              可以点单条送审计,也可以批量入队异步审计(进度到任务中心看)
            </CardDescription>
          </CardHeader>
          {sitemapOpen && (
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <Input
                  placeholder="站点地址,如 https://example.com(只取站点根)"
                  value={sitemapUrl}
                  onChange={(e) => setSitemapUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !sitemapLoading) void handleDiscoverSitemap()
                  }}
                  className="max-w-md"
                  disabled={sitemapLoading}
                />
                <Button onClick={() => void handleDiscoverSitemap()} disabled={sitemapLoading}>
                  {sitemapLoading && <Loader2 className="mr-1 size-3.5 animate-spin" />}
                  {sitemapLoading ? "读取中…" : "发现 URL"}
                </Button>
                {sitemapError && <p className="text-red-600 text-sm">{sitemapError}</p>}
              </div>

              {sitemapResult && (
                <div className="space-y-2">
                  <p className="text-xs text-slate-600">
                    在 <span className="font-mono">{sitemapResult.origin}</span> 发现{" "}
                    <span className="font-medium">{sitemapResult.urls.length}</span> 个 URL ·{" "}
                    {sitemapResult.fromRobots
                      ? `来自 robots.txt 声明的 sitemap(声明 ${sitemapResult.declared.length} 个)`
                      : "robots.txt 里没有 Sitemap 声明,退回 /sitemap.xml"}
                    {" · "}读取 sitemap 文件 {sitemapResult.fetched.length} 个
                  </p>
                  {/* 截断必须显式说出来:悄悄给半截列表,用户会以为站点就只有这些页面 */}
                  {sitemapResult.truncated && (
                    <p className="text-[11px] text-amber-600">
                      已达服务端上限,列表被截断 —— 下面是其中一部分,不是全部 URL
                    </p>
                  )}
                  {sitemapFailed.length > 0 && (
                    <p className="text-[11px] text-slate-400">
                      有 {sitemapFailed.length} 个 sitemap 读取失败:{sitemapFailed[0].url} ——{" "}
                      {sitemapFailed[0].error || "未知原因"}
                    </p>
                  )}

                  {sitemapResult.urls.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {sitemapResult.fromRobots
                        ? "robots.txt 里声明的 sitemap 没解析出任何页面 URL —— 文件可能是空的,或格式不被识别"
                        : "robots.txt 里没有 Sitemap 声明,/sitemap.xml 也取不到 —— 该站点没有可发现的 sitemap"}
                    </p>
                  ) : (
                    <>
                      <div className="max-h-72 overflow-y-auto rounded-md border">
                        {sitemapResult.urls.map((u) => (
                          <div
                            key={u}
                            className="flex items-center gap-2 border-b px-2 py-1 last:border-b-0"
                          >
                            <span className="min-w-0 flex-1 truncate font-mono text-xs" title={u}>
                              {u}
                            </span>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => auditFromSitemap(u)}
                              disabled={submitting || running}
                            >
                              审计
                            </Button>
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs text-muted-foreground">批量条数</span>
                        <Input
                          type="number"
                          min={1}
                          max={SITEMAP_BATCH_MAX}
                          value={batchCount}
                          onChange={(e) =>
                            setBatchCount(
                              Math.max(1, Math.min(SITEMAP_BATCH_MAX, Number(e.target.value) || 5)),
                            )
                          }
                          className="w-16"
                          disabled={batchLoading}
                        />
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void handleBatchEnqueue()}
                          disabled={batchLoading}
                        >
                          {batchLoading && <Loader2 className="mr-1 size-3.5 animate-spin" />}
                          {batchLoading
                            ? "入队中…"
                            : `审计前 ${Math.min(batchCount, sitemapResult.urls.length)} 条(异步)`}
                        </Button>
                        {batchNote && <p className="text-xs text-emerald-600">{batchNote}</p>}
                        {batchError && <p className="text-xs text-red-600">{batchError}</p>}
                      </div>
                      <p className="text-[11px] text-slate-400">
                        批量按列表顺序逐条入队(每条一个审计任务),中途失败会指出是哪条 URL;
                        返回结果后到「任务中心」看进度
                      </p>
                      {/* 粘贴框优先于 URL,不说清楚的话点列表里的「审计」会审出粘贴的那份 HTML */}
                      {html.trim() && (
                        <p className="text-[11px] text-amber-600">
                          审计目标里粘了 HTML:点下面列表的「审计」会忽略它,按这条 URL 实际抓取
                        </p>
                      )}
                    </>
                  )}
                </div>
              )}
            </CardContent>
          )}
        </Card>

        {result && (
          <div className="grid gap-6 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>总分</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col items-center py-8">
                <div className={`text-5xl font-bold ${scoreColor(result.score)}`}>{result.score}</div>
                <p className="mt-2 text-sm text-muted-foreground">
                  {result.score >= 80 ? "优秀" : result.score >= 60 ? "待优化" : "需修复"}
                  {result.latencyMs != null && <> · 耗时 {result.latencyMs}ms</>}
                  {result.geoScore != null && <> · GEO {result.geoScore}</>}
                </p>
                <p className="mt-1 text-[11px] text-slate-400">
                  任务 #{result.taskId} · 报告 #{result.reportId}
                </p>
                {result.url && <p className="mt-1 max-w-full truncate text-xs text-muted-foreground">{result.url}</p>}
              </CardContent>
            </Card>

            <Card className="md:col-span-2">
              <CardHeader>
                <CardTitle>各检测项得分</CardTitle>
              </CardHeader>
              <CardContent>
                {radarData.length === 0 ? (
                  <p className="py-16 text-center text-sm text-muted-foreground">
                    该报告没有分项评分(result_json.categoryScores 为空)
                  </p>
                ) : (
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <RadarChart data={radarData} outerRadius="70%">
                        <PolarGrid />
                        <PolarAngleAxis dataKey="category" tick={{ fontSize: 12 }} />
                        <PolarRadiusAxis domain={[0, 100]} tickCount={5} tick={{ fontSize: 10 }} />
                        <Radar name="得分" dataKey="score" stroke="#4f46e5" fill="#4f46e5" fillOpacity={0.35} />
                        <Tooltip />
                      </RadarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {result && (
          <div className="grid gap-6 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>问题分布</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={severityData}>
                      <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                      <Tooltip />
                      <Bar dataKey="count" name="问题数" radius={[4, 4, 0, 0]}>
                        {severityData.map((_, i) => (
                          <Cell key={i} fill={["#ef4444", "#f59e0b", "#64748b"][i]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card className="md:col-span-2">
              <CardHeader>
                <CardTitle>问题清单</CardTitle>
              </CardHeader>
              <CardContent>
                {result.issues.length === 0 ? (
                  <p className="text-sm text-muted-foreground">未发现结构问题</p>
                ) : (
                  <ul className="space-y-2">
                    {result.issues.map((it, i) => {
                      // 数据来自报告里的 result_json,严重度字段可能是未知值:兜底按"轻微"展示而不是崩掉
                      const sev = SEVERITY_META[it.severity] ?? SEVERITY_META.low
                      return (
                        <li key={i} className="rounded-md border p-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${sev.badge}`}>
                              {sev.label}
                            </span>
                            <span className="text-xs text-muted-foreground">{CATEGORY_LABELS[it.type] ?? it.type}</span>
                            <span className="text-sm font-medium">{it.message}</span>
                          </div>
                          <p className="text-xs text-muted-foreground mt-1">{it.suggestion}</p>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {result && result.suggestions.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>优化建议</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc pl-5 space-y-1 text-sm">
                {result.suggestions.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}

        {result && (
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between gap-2">
                <CardTitle>AI 改写建议</CardTitle>
                <Button variant="outline" size="sm" onClick={handleRewrite} disabled={rewriteLoading}>
                  {rewriteLoading ? (
                    <Loader2 className="mr-1 size-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="mr-1 size-3.5" />
                  )}
                  {rewriteLoading ? "生成中…" : "基于规则+模型生成改写建议"}
                </Button>
              </div>
              <CardDescription>
                结合审计发现的结构问题,由模型输出可直接替换的标题、Meta、H1 与正文改写
              </CardDescription>
            </CardHeader>
            <CardContent>
              {rewriteError && <p className="text-red-600 text-sm">{rewriteError}</p>}

              {rewriteResult?.modelError && (
                <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200/70">
                  模型生成失败:{rewriteResult.modelError}(本次仅展示规则建议)
                </p>
              )}

              {rewriteResult && rewriteResult.suggestions.length === 0 && !rewriteResult.modelError && (
                <p className="text-sm text-muted-foreground">未生成改写建议</p>
              )}

              {rewriteResult && rewriteResult.suggestions.length > 0 && (
                <ul className="space-y-2">
                  {rewriteResult.suggestions.map((s, i) => (
                    <li key={i} className="rounded-md border p-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="rounded-md bg-[#7E67F6]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#7E67F6]">
                          {REWRITE_CATEGORY_LABELS[s.category] ?? s.category}
                        </span>
                        {s.target && <span className="text-xs text-muted-foreground">{s.target}</span>}
                        <Button
                          size="sm"
                          variant="outline"
                          className="ml-auto"
                          onClick={() => copySuggestion(i, s.recommendation)}
                        >
                          {rewriteCopiedIndex === i ? "已复制" : "复制"}
                        </Button>
                      </div>
                      {s.issue && <p className="mt-1 text-xs text-muted-foreground">问题:{s.issue}</p>}
                      {s.current && (
                        <p className="mt-1 text-xs text-muted-foreground line-through decoration-red-300">当前:{s.current}</p>
                      )}
                      <p className="mt-1.5 rounded bg-muted px-2 py-1.5 text-sm font-medium whitespace-pre-wrap">
                        {s.recommendation}
                      </p>
                      {s.reason && <p className="mt-1 text-xs text-muted-foreground">原因:{s.reason}</p>}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    )
}