import { Fragment, useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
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
}

interface StageEntry {
    stage: string
    at: string
    progress: number
    durationMs: number | null
}

const TASK_TYPE_LABELS: Record<string, string> = {
    keyword_research: "关键词研究",
    keyword_expand: "关键词扩展",
    outline_generate: "大纲生成",
    article_generate: "文章生成",
    article_stage_regen: "分段重写",
    article_compare: "多模型对比",
    geo_enhance: "GEO 增强",
    competitor_analyze: "竞品分析",
    competitor_gap: "内容缺口",
    serp_search: "SERP 检索",
    page_audit: "站内审计",
    rag_index: "RAG入库",
    rag_search: "RAG检索",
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

function taskTypeLabel(type: string): string {
    return TASK_TYPE_LABELS[type] ?? type
}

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

  export default function TaskCenter() {
    const [tasks, setTasks] = useState<Task[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [filter, setFilter] = useState("all")
    const [expandedId, setExpandedId] = useState<number | null>(null)
    const [hasBusy, setHasBusy] = useState(false)
    // 实时流收到的阶段(终态后丢弃,改用数据库里带真实耗时的 stages)
    const [liveStages, setLiveStages] = useState<Record<number, StageEntry[]>>({})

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

    useEffect(() => {
      if (!hasBusy) return
      const timer = setInterval(load, 5000)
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
                            <td className="px-3 py-2.5 font-medium text-slate-900">{taskTypeLabel(t.taskType)}</td>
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
                                 {t.status === "pending_review" && (
                                    <div className="mb-4 flex items-start gap-2 rounded-md bg-amber-50 p-3 text-xs text-amber-800 ring-1 ring-amber-200/70">
                                      <ShieldAlert className="mt-0.5 size-4 shrink-0" />
                                      <p>
                                        该文章自检分数低于 80,已标记为待审核。
                                        {t.outputJson?.seo_score != null && (
                                          <>当前分数 <b>{String(t.outputJson.seo_score)}</b>,共 <b>{String(t.outputJson.seo_issue_count ?? 0)}</b> 个问题。</>
                                        )}
                                        请到「AI 内容写作」确认并优化后发布。
                                      </p>
                                    </div>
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