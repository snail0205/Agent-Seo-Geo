import { Fragment, useEffect, useMemo, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
    Check,
    CheckCircle2,
    ChevronDown,
    ChevronRight,
    ClipboardList,
    ListChecks,
    Loader2,
    RefreshCw,
    ShieldAlert,
    XCircle,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api"
import { isTerminalStatus, useTaskStream, type TaskProgressEvent } from "@/lib/task-stream"
import { useProject } from "@/lib/project"


interface Task {
    id: number
    taskType: string
    /** 后端 QUEUE_TASK_LABELS 给出的中文名,覆盖全部异步类型(前端不再自带一份会漂移的映射) */
    taskTypeLabel: string
    status: string
    stage: string | null
    inputJson: Record<string, unknown> | null
    outputJson: Record<string, unknown> | null
    errorMessage: string | null
    traceId: string | null
    modelProvider: string | null
    modelName: string | null
    durationMs: number | null
    fallbackCount: number
    progress: number
    stages: StageEntry[] | null
    attempts: number
    createdAt: string
    updatedAt: string | null
    startedAt: string | null
    finishedAt: string | null
    /** 任务产出的文章(来自 output_json.article_id),没有则为 null */
    articleId: number | null
    /** 只有卡在人工审核门(status=pending_review 且有文章)时才非空 */
    review: TaskReview | null
}

/** 后端给的人工审核动作描述:按钮文案与"是否必填说明"都由它决定 */
interface ReviewAction {
    action: 'approve' | 'rollback' | 'reject'
    label: string
    requiresNote: boolean
}

interface TaskReview {
    articleId: number
    endpoint: string
    actions: ReviewAction[]
}

/** 审核动作返回的是文章行,这里只关心状态变化的展示 */
interface ReviewedArticle {
    id: number
    status: string
}

const ARTICLE_STATUS_LABELS: Record<string, string> = {
    outline_review: "待确认大纲",
    draft: "草稿",
    in_review: "待审核",
    approved: "已通过",
    rejected: "已驳回",
    published: "已发布",
}

interface StageEntry {
    stage: string
    at: string
    progress: number
    durationMs: number | null
}

const STATUS_META: Record<string, { label: string; badge: string }> = {
    queued: { label: "排队中", badge: "bg-indigo-100 text-indigo-700" },
    pending: { label: "排队中", badge: "bg-slate-100 text-slate-600" },
    running: { label: "执行中", badge: "bg-blue-100 text-blue-700" },
    completed: { label: "已完成", badge: "bg-emerald-100 text-emerald-700" },
    failed: { label: "失败", badge: "bg-red-100 text-red-700" },
    pending_review: { label: "待审核", badge: "bg-amber-100 text-amber-700" },
    canceled: { label: "已取消", badge: "bg-slate-100 text-slate-500" },
}

const STAGE_LABELS: Record<string, string> = {
    queued: "排队等待",
    starting: "启动",
    retry: "失败重试",
    rag_search: "RAG 检索",
    rag_search_failed: "RAG 检索失败",
    llm_call: "模型生成",
    seo_check: "SEO 自检",
    seo_check_failed: "SEO 自检失败",
    scanning: "页面扫描",
    done: "完成",
    canceled: "已取消",
    // 人工审核门裁决后后端把阶段改成 review_<decision>(见 ArticlesService.settleReviewTasks)
    review_approved: "人工审核通过",
    review_outline_approved: "大纲确认通过",
    review_rejected: "人工驳回",
    review_outline_rejected: "大纲驳回",
    review_rolled_back_to_outline_review: "回退到大纲节点",
    review_rolled_back_to_in_review: "回退到待审核",
}

// 排队中/执行中都属于「没结束」,需要轮询兜底 + 订阅实时流
const BUSY_STATUSES = ["queued", "pending", "running"]

const FILTERS = [
    { value: "all", label: "全部" },
    { value: "running", label: "执行中" },
    { value: "queued", label: "排队中" },
    { value: "completed", label: "已完成" },
    { value: "failed", label: "失败" },
    { value: "pending_review", label: "待审核" },
]

// 输出面板里单个字符串的展示上限(完整 HTML 产物见 jsonBlock 注释)
const MAX_JSON_STRING = 200

const SUMMARY_KEYS = [
    "seed",
    "keyword",
    "url",
    "count",
    "sections",
    "rag_chunks",
    "keyword_count",
    "html_chars",
    "project_id",
    "score",
    "issue_count",
    "article_id",
]

function statusMeta(status: string): { label: string; badge: string } {
    return STATUS_META[status] ?? { label: status, badge: "bg-slate-100 text-slate-600" }
}

function scoreColor(score: number): string {
    if (score >= 80) return "bg-emerald-50 text-emerald-700"
    if (score >= 60) return "bg-amber-50 text-amber-700"
    return "bg-red-50 text-red-700"
}

function stageLabel(stage: string | null): string {
    return stage ? STAGE_LABELS[stage] ?? stage : "—"
}
function summaryOf(obj: Record<string, unknown> | null): string {
    if (!obj) return "—"
    const parts: string[] = []
    for (const k of SUMMARY_KEYS) {
      const v = obj[k]
      if (v !== undefined && v !== null) parts.push(`${k}: ${v}`)
    }
    if (parts.length) return parts.join(" · ")
    const raw = JSON.stringify(obj)
    return raw.length > 120 ? raw.slice(0, 120) + "…" : raw
  }

  function fmtDuration(ms: number | null): string {
    if (ms == null) return "—"
    if (ms < 1000) return `${ms}ms`
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
    return `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s`
  }

  function fmtTime(iso: string | null): string {
    if (!iso) return "—"
    const d = new Date(iso)
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  /**
   * 输出面板渲染。geo_enhance / article_compare 会把完整产物(整篇 HTML)写进
   * output_json —— 异步路径下这是前端唯一的取回处。直接 stringify 会让页面
   * 铺开几万字符,所以对超长字符串逐个截断(截断只影响展示,DB 里仍是全文)。
   */
  function jsonBlock(obj: Record<string, unknown> | null): string {
    if (!obj) return "无"
    return JSON.stringify(
      obj,
      (_key, value) => {
        if (typeof value === "string" && value.length > MAX_JSON_STRING) {
          return `${value.slice(0, MAX_JSON_STRING)}…(共 ${value.length} 字符,已截断展示)`
        }
        return value
      },
      2,
    )
  }

  /**
   * 行内实时进度(PRD 4/7.4)。每个「未结束」的任务订阅自己的 SSE 流,
   * 已结束的行不建立连接(历史任务只静态展示落库的进度与阶段)。
   * 必须独立成组件:hooks 不能在 map 回调里调用。
   */
  function LiveTaskProgress({
    task,
    onEvent,
  }: {
    task: Task
    onEvent: (taskId: number, event: TaskProgressEvent) => void
  }) {
    const busy = BUSY_STATUSES.includes(task.status)
    const { event } = useTaskStream(task.id, busy, (e) => onEvent(task.id, e))

    const progress = Math.min(100, Math.max(0, event?.progress ?? task.progress ?? 0))
    const stage = event?.stage ?? task.stage
    const running = (event?.status ?? task.status) === "running"
    const queued = (event?.status ?? task.status) === "queued"

    return (
      <div className="w-32">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className={cn(
              "h-full rounded-full transition-all duration-500",
              running ? "bg-blue-500" : queued ? "bg-indigo-400" : "bg-emerald-500",
            )}
            style={{ width: `${progress}%` }}
          />
        </div>
        <p className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
          {(busy || running) && <Loader2 className="size-3 animate-spin text-blue-500" />}
          {stageLabel(stage)}
          <span className="font-mono text-slate-400">{progress}%</span>
        </p>
      </div>
    )
  }

  /** 阶段时间线:PRD 7.4「显示每个 AI 工作流所处节点与耗时」 */
  function StageTimeline({ entries }: { entries: StageEntry[] }) {
    if (!entries.length) return <p className="text-xs text-slate-400">暂无阶段记录</p>
    return (
      <ol className="space-y-1">
        {entries.map((e, i) => (
          <li key={`${e.stage}-${e.at}-${i}`} className="flex items-center gap-2 text-xs text-slate-600">
            <span className="size-1.5 rounded-full bg-[#7E67F6]" />
            <span className="font-medium">{stageLabel(e.stage)}</span>
            <span className="font-mono text-slate-400">{e.progress}%</span>
            <span className="font-mono text-slate-400">{fmtTime(e.at)}</span>
            {e.durationMs != null && <span className="text-slate-400">耗时 {fmtDuration(e.durationMs)}</span>}
          </li>
        ))}
      </ol>
    )
  }

  /**
   * 人工审核门(PRD 7.4)的可操作入口。
   *
   * 之前这里只有一句"请到内容写作确认"的提示 —— 人工门只有提示没有按钮,等于没门。
   * 现在按钮完全由后端 review.actions 驱动:哪些动作在当前状态合法是状态机的知识,
   * 前端再抄一份必然漂移;非法流转由后端返回 400,这里照原样展示原因。
   * 必填说明用行内输入(不是 window.prompt),因为驳回意见是要落库的正式字段。
   */
  function ReviewGate({
    taskId,
    review,
    seoScore,
    seoIssueCount,
    onRefresh,
    onFeedback,
  }: {
    taskId: number
    review: TaskReview
    seoScore: string | null
    seoIssueCount: string | null
    onRefresh: () => Promise<void> | void
    onFeedback: (feedback: { taskId: number; message: string; ok: boolean }) => void
  }) {
    const [note, setNote] = useState("")
    /** 正在等待填写说明的动作(requiresNote 的动作点一下不会直接提交) */
    const [askingNote, setAskingNote] = useState<ReviewAction['action'] | null>(null)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    async function submit(action: ReviewAction, withNote?: string) {
      const trimmed = (withNote ?? "").trim()
      if (action.requiresNote && !trimmed) {
        setError(`「${action.label}」必须填写说明,空说明会被后端拒绝(400)`)
        return
      }
      setBusy(true)
      setError(null)
      try {
        const article = await api<ReviewedArticle>(review.endpoint, {
          method: "POST",
          body: JSON.stringify(trimmed ? { action: action.action, note: trimmed } : { action: action.action }),
        })
        setAskingNote(null)
        setNote("")
        // 任务一旦被裁决就不再是 pending_review,这个门会消失,
        // 所以结果文案交给父级挂在展开面板上,否则用户什么都看不到。
        onFeedback({
          taskId,
          ok: true,
          message: `已提交「${action.label}」,文章 #${article.id} 当前状态:${ARTICLE_STATUS_LABELS[article.status] ?? article.status}`,
        })
        await onRefresh()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    }

    const askingAction = askingNote ? review.actions.find((a) => a.action === askingNote) ?? null : null

    return (
      <div className="mb-4 rounded-md bg-amber-50 p-3 ring-1 ring-amber-200/70">
        <div className="flex items-start gap-2">
          <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-600" />
          <div className="min-w-0 flex-1">
            <p className="text-xs text-amber-800">
              该任务卡在人工审核门:文章 #{review.articleId}
              {seoScore != null && (
                <>
                  ,SEO 自检分 <b>{seoScore}</b>
                  {seoIssueCount != null && <>、<b>{seoIssueCount}</b> 个问题</>}
                </>
              )}
              ,低于阈值,需要人工裁决后才会进入下一步。
            </p>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              {review.actions.map((a) => (
                <Button
                  key={a.action}
                  size="sm"
                  variant={a.action === "reject" ? "destructive" : a.action === "approve" ? "default" : "outline"}
                  disabled={busy}
                  onClick={() => {
                    if (a.requiresNote) {
                      setAskingNote(a.action)
                      setNote("")
                      setError(null)
                      return
                    }
                    void submit(a)
                  }}
                >
                  {busy ? (
                    <Loader2 className="mr-1 size-3.5 animate-spin" />
                  ) : a.action === "approve" ? (
                    <Check className="mr-1 size-3.5" />
                  ) : null}
                  {a.label}
                </Button>
              ))}
              <span className="text-[11px] text-amber-700/80">
                动作由后端状态机裁决,当前状态不允许的动作会返回 400 并在此处显示原因
              </span>
            </div>

            {askingAction && (
              <div className="mt-2 space-y-2 rounded-md bg-white/70 p-2 ring-1 ring-amber-200">
                <p className="text-[11px] text-slate-500">
                  「{askingAction.label}」必须填写说明(必填,留空后端会返回 400)
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="min-w-[240px] flex-1 bg-white"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="例如:结构不符,需要退回大纲重做"
                  />
                  <Button size="sm" disabled={busy} onClick={() => void submit(askingAction, note)}>
                    {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Check className="mr-1 size-3.5" />}
                    确认提交
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setAskingNote(null)
                      setNote("")
                      setError(null)
                    }}
                  >
                    取消
                  </Button>
                </div>
              </div>
            )}

            {error && (
              <p className="mt-2 rounded-md bg-red-50 p-2 text-xs text-red-700 ring-1 ring-red-100">{error}</p>
            )}
          </div>
        </div>
      </div>
    )
  }

  export default function TaskCenter() {
    const [tasks, setTasks] = useState<Task[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [filter, setFilter] = useState("all")
    const [expandedId, setExpandedId] = useState<number | null>(null)
    const [hasBusy, setHasBusy] = useState(false)
    // 实时流收到的阶段(终态后丢弃,改用数据库里带真实耗时的 stages)
    const [liveStages, setLiveStages] = useState<Record<number, StageEntry[]>>({})
    /**
     * 人工审核动作的结果。动作成功后任务就不再是 pending_review,审核门会卸载,
     * 因此结果文案必须存在父级(挂在展开面板上),否则用户看不到任何反馈。
     */
    const [reviewFeedback, setReviewFeedback] = useState<{ taskId: number; message: string; ok: boolean } | null>(
      null,
    )

    const { currentProjectId } = useProject()

    async function load() {
      try {
        // 带 project_id:项目级 ACL 下,普通成员不带项目上下文的业务请求会被 403 拒绝
        const qs = currentProjectId ? `?project_id=${currentProjectId}` : ""
        const data = await api<Task[]>(`/api/tasks${qs}`)
        setTasks(data)
        setHasBusy(data.some((t) => BUSY_STATUSES.includes(t.status)))
        setError(null)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    }

    /** 把 SSE 的每帧进度合并进列表,终态后再拉一次完整行(拿 output/error/耗时) */
    function applyLiveEvent(taskId: number, event: TaskProgressEvent) {
      setTasks((prev) =>
        prev.map((t) =>
          t.id === taskId
            ? { ...t, status: event.status, stage: event.stage, progress: event.progress, updatedAt: event.at }
            : t,
        ),
      )
      setLiveStages((prev) => {
        const arr = prev[taskId] ?? []
        const last = arr[arr.length - 1]
        if (last && last.stage === event.stage && last.at === event.at) return prev
        return {
          ...prev,
          [taskId]: [
            ...arr,
            { stage: event.stage ?? "", at: event.at, progress: event.progress, durationMs: null },
          ],
        }
      })
      if (isTerminalStatus(event.status)) {
        setLiveStages((prev) => {
          const next = { ...prev }
          delete next[taskId]
          return next
        })
        void load()
      }
    }

    useEffect(() => {
      load()
      // 切换项目要重新拉取(请求带 project_id)
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentProjectId])

    // 轮询必须走 ref 取「当前这一版」load。
    // 直接 setInterval(load, 5000) 会把那一次渲染的 load 闭包固定下来,而它捕获的是
    // 当时的 currentProjectId —— 用户在任务执行期间切换项目,轮询会一直带着**旧项目**
    // 的 project_id 去查,并且每 5 秒把列表覆盖回旧项目的数据,看起来像"切了项目但没生效"。
    // 依赖数组里加 load 又会因为 load 每次渲染都是新函数而无限重建定时器。
    // 赋值放在 effect 里(而不是渲染期):渲染期写 ref 属于副作用,react-hooks/refs 会拦。
    const loadRef = useRef(load)
    useEffect(() => {
      loadRef.current = load
    })

    useEffect(() => {
      if (!hasBusy) return
      const timer = setInterval(() => void loadRef.current(), 5000)
      return () => clearInterval(timer)
    }, [hasBusy])

    const stats = useMemo(
      () => ({
        total: tasks.length,
        running: tasks.filter((t) => BUSY_STATUSES.includes(t.status)).length,
        queued: tasks.filter((t) => t.status === "queued").length,
        completed: tasks.filter((t) => t.status === "completed").length,
        failed: tasks.filter((t) => t.status === "failed").length,
        pendingReview: tasks.filter((t) => t.status === "pending_review").length,
      }),
      [tasks],
    )

    const filtered = useMemo(() => {
      if (filter === "all") return tasks
      if (filter === "running") return tasks.filter((t) => BUSY_STATUSES.includes(t.status))
      return tasks.filter((t) => t.status === filter)
    }, [tasks, filter])

    const statCards = [
      { label: "任务总数", value: stats.total, icon: ClipboardList, iconBg: "bg-[#7E67F6]/10 text-[#7E67F6]" },
      { label: "执行中", value: stats.running, icon: ListChecks, iconBg: "bg-blue-500/10 text-blue-600" },
      { label: "排队中", value: stats.queued, icon: Loader2, iconBg: "bg-indigo-500/10 text-indigo-600" },
      { label: "待审核", value: stats.pendingReview, icon: ShieldAlert, iconBg: "bg-amber-500/10 text-amber-600" },
      { label: "已完成", value: stats.completed, icon: CheckCircle2, iconBg: "bg-emerald-500/10 text-emerald-600" },
      { label: "失败", value: stats.failed, icon: XCircle, iconBg: "bg-red-500/10 text-red-600" },
    ]

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">任务中心</h1>
            <p className="text-muted-foreground mt-1">
              查看关键词研究、内容生成、站内审计等 AI 任务的执行状态与历史记录
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            {loading ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <RefreshCw className="mr-1 size-3.5" />}
            刷新
          </Button>
        </div>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
          {statCards.map((s) => (
            <Card key={s.label}>
              <CardContent className="flex items-center gap-3 py-4">
                <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", s.iconBg)}>
                  <s.icon className="size-4" />
                </span>
                <div>
                  <p className="text-[13px] font-medium text-slate-500">{s.label}</p>
                  <p className="text-2xl font-semibold tracking-tight text-slate-900">{s.value}</p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle>任务列表</CardTitle>
              {hasBusy && (
                <span className="flex items-center gap-1.5 text-xs text-blue-600">
                  <Loader2 className="size-3.5 animate-spin" /> 有任务执行中,每 5 秒自动刷新
                </span>
              )}
            </div>
          </CardHeader>
          <CardContent className="px-0">
            <div className="flex flex-wrap gap-1.5 px-5 pb-3">
              {FILTERS.map((f) => (
                <button
                  key={f.value}
                  onClick={() => setFilter(f.value)}
                  className={cn(
                    "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                    filter === f.value
                      ? "bg-[#7E67F6]/10 text-[#7E67F6]"
                      : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {error && <p className="px-5 pb-3 text-sm text-red-600">{error}</p>}

            {!error && filtered.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground">
                {loading ? "加载中…" : "暂无任务,先去关键词研究或内容工作台触发一个任务吧"}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-y border-slate-100 text-left text-[11px] uppercase tracking-wide text-slate-400">
                      <th className="w-8 px-3 py-2" />
                      <th className="px-2 py-2 font-medium">ID</th>
                      <th className="px-3 py-2 font-medium">任务类型</th>
                      <th className="px-3 py-2 font-medium">摘要</th>
                      <th className="px-3 py-2 font-medium">状态</th>
                      <th className="px-3 py-2 font-medium">阶段进度</th>
                      <th className="px-3 py-2 font-medium">模型</th>
                      <th className="px-3 py-2 font-medium">耗时</th>
                      <th className="px-3 py-2 font-medium">创建时间</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.map((t) => {
                      const sm = statusMeta(t.status)
                      const expanded = expandedId === t.id
                      return (
                        <Fragment key={t.id}>
                          <tr
                            className="cursor-pointer transition-colors hover:bg-slate-50/70"
                            onClick={() => setExpandedId(expanded ? null : t.id)}
                          >
                            <td className="px-3 py-2.5">
                              {expanded ? (
                                <ChevronDown className="size-3.5 text-slate-400" />
                              ) : (
                                <ChevronRight className="size-3.5 text-slate-400" />
                              )}
                            </td>
                            <td className="px-2 py-2.5 font-mono text-slate-500">#{t.id}</td>
                            <td className="px-3 py-2.5 font-medium text-slate-900">{t.taskTypeLabel}</td>
                            <td className="max-w-[240px] truncate px-3 py-2.5 text-slate-500" title={summaryOf(t.inputJson)}>
                              {summaryOf(t.inputJson)}
                            </td>
                            <td className="px-3 py-2.5">
                                <div className="flex flex-col items-start gap-1">
                                  <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", sm.badge)}>
                                    {sm.label}
                                  </span>
                                  {t.outputJson?.seo_score != null && (
                                    <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", scoreColor(Number(t.outputJson.seo_score)))}>
                                      自检 {String(t.outputJson.seo_score)}
                                    </span>
                                  )}
                                </div>
                              </td>
                            <td className="px-3 py-2.5">
                              <LiveTaskProgress task={t} onEvent={applyLiveEvent} />
                            </td>
                            <td className="px-3 py-2.5 text-slate-500">
                              {t.modelName ? `${t.modelProvider ?? ""}/${t.modelName}` : "—"}
                              {t.fallbackCount > 0 && (
                                <span className="ml-1.5 rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">
                                  回退×{t.fallbackCount}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-slate-500">{fmtDuration(t.durationMs)}</td>
                            <td className="px-3 py-2.5 text-slate-500">{fmtTime(t.createdAt)}</td>
                          </tr>
                          {expanded && (
                            <tr>
                              <td />
                              <td colSpan={8} className="bg-slate-50/60 px-5 py-4">
                                 {t.status === "pending_review" && t.review && (
                                   <ReviewGate
                                     taskId={t.id}
                                     review={t.review}
                                     seoScore={t.outputJson?.seo_score != null ? String(t.outputJson.seo_score) : null}
                                     seoIssueCount={
                                       t.outputJson?.seo_issue_count != null
                                         ? String(t.outputJson.seo_issue_count)
                                         : null
                                     }
                                     onRefresh={load}
                                     onFeedback={setReviewFeedback}
                                   />
                                 )}
                                 {t.status === "pending_review" && !t.review && (
                                   <div className="mb-4 flex items-start gap-2 rounded-md bg-amber-50 p-3 text-xs text-amber-800 ring-1 ring-amber-200/70">
                                     <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                                     <p>
                                       该任务停在「待审核」,但接口没有返回可执行的审核动作(任务未关联文章)。
                                       请到「文章库」按文章状态处理。
                                     </p>
                                   </div>
                                 )}
                                 {reviewFeedback?.taskId === t.id && (
                                   <p
                                     className={cn(
                                       "mb-4 rounded-md p-3 text-xs ring-1",
                                       reviewFeedback.ok
                                         ? "bg-emerald-50 text-emerald-800 ring-emerald-200/70"
                                         : "bg-red-50 text-red-700 ring-red-100",
                                     )}
                                   >
                                     {reviewFeedback.message}
                                   </p>
                                 )}
                                <div className="mb-4">
                                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                                    阶段时间线
                                  </p>
                                  <div className="mt-1.5">
                                    <StageTimeline
                                      entries={
                                        BUSY_STATUSES.includes(t.status)
                                          ? (liveStages[t.id] ?? t.stages ?? [])
                                          : (t.stages ?? [])
                                      }
                                    />
                                  </div>
                                </div>
                                <div className="grid gap-4 lg:grid-cols-2">
                                  <div>
                                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">输入</p>
                                    <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-white p-3 text-xs text-slate-600 ring-1 ring-slate-200/70">
                                      {jsonBlock(t.inputJson)}
                                    </pre>
                                  </div>
                                  <div>
                                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">输出</p>
                                    <pre className="mt-1 max-h-40 overflow-auto rounded-md bg-white p-3 text-xs text-slate-600 ring-1 ring-slate-200/70">
                                      {jsonBlock(t.outputJson)}
                                    </pre>
                                  </div>
                                </div>
                                {t.errorMessage && (
                                  <p className="mt-3 rounded-md bg-red-50 p-3 text-xs text-red-700 ring-1 ring-red-100">
                                    错误: {t.errorMessage}
                                  </p>
                                )}
                                <p className="mt-3 text-xs text-slate-400">
                                  Trace ID: {t.traceId ?? "—"} · 模型:{" "}
                                  {t.modelName ? `${t.modelProvider ?? ""}/${t.modelName}` : "—"}
                                  {t.articleId != null && <> · 关联文章: #{t.articleId}</>}
                                </p>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    )
  }