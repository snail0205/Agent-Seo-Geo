import { useEffect, useMemo, useState } from "react"
import {
    Area,
    AreaChart,
    CartesianGrid,
    Cell,
    Pie,
    PieChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
  } from "recharts"
import {
    ArrowRight,
    CheckCircle2,
    Clock,
    Cpu,
    FileText,
    Hash,
    Loader2,
    RefreshCw,
    ShieldCheck,
    Sparkles,
    XCircle,
  } from "lucide-react"
  import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
  import { cn } from "@/lib/utils"
  import { api } from "@/lib/api"
  import { useProject } from "@/lib/project"

  interface TaskItem {
    id: number
    taskType: string
    status: string
    stage: string | null
    modelProvider: string | null
    modelName: string | null
    durationMs: number | null
    createdAt: string
  }

  interface KeywordItem {
    id: number
    keyword: string
    intent: string | null
    searchVolume: number
    kdScore: number
    priorityScore: number
    status: string
  }

  interface ArticleItem {
    id: number
    title: string
    status: string
    modelProvider: string | null
    modelName: string | null
    createdAt: string
  }

  interface AuditItem {
    id: number
    url: string | null
    score: number
    createdAt: string
  }

  interface ModelConfigItem {
    id: number
    provider: string
    modelName: string
    capability: string
    isDefault: boolean
    isActive: boolean
  }

  const TASK_TYPE_LABELS: Record<string, string> = {
    keyword_research: "关键词研究",
    keyword_expand: "关键词扩展",
    outline_generate: "大纲生成",
    article_generate: "文章生成",
    page_audit: "站内审计",
    rag_index: "RAG 入库",
    rag_search: "RAG 检索",
  }

  const INTENT_LABEL: Record<string, string> = {
    informational: "信息型",
    transactional: "交易型",
    navigational: "导航型",
    commercial: "商业调研",
  }

  const STATUS_META: Record<string, { label: string; badge: string }> = {
    pending: { label: "排队中", badge: "bg-slate-100 text-slate-600" },
    running: { label: "执行中", badge: "bg-blue-100 text-blue-700" },
    completed: { label: "已完成", badge: "bg-emerald-100 text-emerald-700" },
    failed: { label: "失败", badge: "bg-red-100 text-red-700" },
  }

  const STATUS_COLORS: Record<string, string> = {
    completed: "#10B981",
    running: "#3B82F6",
    pending: "#94A3B8",
    failed: "#EF4444",
  }

  const PROVIDER_STYLE: Record<string, string> = {
    ollama: "bg-[#7E67F6]/10 text-[#7E67F6]",
    openai: "bg-emerald-500/10 text-emerald-600",
    openrouter: "bg-sky-500/10 text-sky-600",
    deepseek: "bg-blue-500/10 text-blue-600",
    qwen: "bg-amber-500/10 text-amber-600",
  }

  function taskTypeLabel(type: string): string {
    return TASK_TYPE_LABELS[type] ?? type
  }

  function statusMeta(status: string): { label: string; badge: string } {
    return STATUS_META[status] ?? { label: status, badge: "bg-slate-100 text-slate-600" }
  }

  function fmtTime(iso: string): string {
    const d = new Date(iso)
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  function buildTrend(tasks: TaskItem[]): { date: string; total: number; completed: number }[] {
    const days = 14
    const now = new Date()
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const buckets: { date: string; total: number; completed: number }[] = []
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
      buckets.push({ date: `${d.getMonth() + 1}/${d.getDate()}`, total: 0, completed: 0 })
    }
    for (const t of tasks) {
      const d = new Date(t.createdAt)
      const day = new Date(d.getFullYear(), d.getMonth(), d.getDate())
      const idx = Math.round((today.getTime() - day.getTime()) / 86400000)
      if (idx >= 0 && idx < days) {
        buckets[days - 1 - idx].total += 1
        if (t.status === "completed") buckets[days - 1 - idx].completed += 1
      }
    }
    return buckets
  }

  function ChartTooltip({
    active,
    payload,
    label,
  }: {
    active?: boolean
    payload?: Array<Record<string, unknown> & { name?: string; value?: number; dataKey?: string }>
    label?: string
  }) {
    if (!active || !payload?.length) return null
    return (
      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
        {label && <p className="mb-1 font-semibold text-slate-900">{label}</p>}
        {payload.map((p) => {
          const item = p as unknown as { name?: string; value?: number; stroke?: string; fill?: string }
          const dotColor = item.stroke ?? item.fill ?? "#94A3B8"
          return (
            <p key={item.name} className="flex items-center justify-between gap-3 text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="size-1.5 rounded-full" style={{ background: dotColor }} />
                {item.name}
              </span>
              <span className="font-medium text-slate-900">{item.value}</span>
            </p>
          )
        })}
      </div>
    )
  }

  export default function Dashboard() {
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)

    const { currentProjectId } = useProject()

    const [tasks, setTasks] = useState<TaskItem[]>([])
    const [keywords, setKeywords] = useState<KeywordItem[]>([])
    const [articles, setArticles] = useState<ArticleItem[]>([])
    const [audits, setAudits] = useState<AuditItem[]>([])
    const [configs, setConfigs] = useState<ModelConfigItem[]>([])

    async function load() {
      setLoading(true)
      setError(null)
      try {
        const q = currentProjectId ? `?project_id=${currentProjectId}` : ""
        const [t, k, a, au, c] = await Promise.all([
          // 任务列表也要带 project_id:项目级 ACL 下,不带项目上下文的业务请求会被拒
          api<TaskItem[]>(`/api/tasks${q}`),
          api<KeywordItem[]>(`/api/keywords${q}`),
          api<ArticleItem[]>(`/api/articles${q}`),
          api<AuditItem[]>(`/api/audits${q}`),
          api<ModelConfigItem[]>("/api/model-configs"),
        ])
        setTasks(t)
        setKeywords(k)
        setArticles(a)
        setAudits(au)
        setConfigs(c)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    }

    useEffect(() => {
      load()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentProjectId])

    const stats = useMemo(() => {
      const completed = tasks.filter((t) => t.status === "completed").length
      const running = tasks.filter((t) => t.status === "running").length
      const pending = tasks.filter((t) => t.status === "pending").length
      const failed = tasks.filter((t) => t.status === "failed").length
      return { total: tasks.length, completed, running, pending, failed }
    }, [tasks])

    const avgAuditScore = useMemo(() => {
      if (!audits.length) return 0
      return Math.round(audits.reduce((s, a) => s + a.score, 0) / audits.length)
    }, [audits])

    const trend = useMemo(() => buildTrend(tasks), [tasks])

    const statusDist = useMemo(
      () =>
        [
          { name: "已完成", value: stats.completed, color: STATUS_COLORS.completed },
          { name: "执行中", value: stats.running, color: STATUS_COLORS.running },
          { name: "失败", value: stats.failed, color: STATUS_COLORS.failed },
          { name: "排队中", value: stats.pending, color: STATUS_COLORS.pending },
        ].filter((s) => s.value > 0),
      [stats],
    )

    const topKeywords = useMemo(
      () => [...keywords].sort((x, y) => y.priorityScore - x.priorityScore || y.id - x.id).slice(0, 8),
      [keywords],
    )

    const recentArticles = useMemo(() => articles.slice(0, 5), [articles])
    const recentTasks = useMemo(() => tasks.slice(0, 6), [tasks])
    const activeConfigs = useMemo(() => configs.filter((c) => c.isActive), [configs])

    const kpis = [
      { label: "关键词", value: keywords.length, sub: "已研究", icon: Hash, iconBg: "bg-[#7E67F6]/10 text-[#7E67F6]" },
      { label: "生成文章", value: articles.length, sub: "篇", icon: FileText, iconBg: "bg-emerald-500/10 text-emerald-600" },
      { label: "站内审计", value: audits.length, sub: "份报告", icon: ShieldCheck, iconBg: "bg-sky-500/10 text-sky-600" },
      {
        label: "平均审计得分",
        value: avgAuditScore,
        sub: avgAuditScore >= 80 ? "优秀" : avgAuditScore >= 60 ? "待优化" : "需修复",
        icon: Sparkles,
        iconBg: "bg-amber-500/10 text-amber-600",
      },
    ]

    function ActivityIcon({ status }: { status: string }) {
      if (status === "completed") return <CheckCircle2 className="size-3.5" />
      if (status === "failed") return <XCircle className="size-3.5" />
      if (status === "running") return <Loader2 className="size-3.5 animate-spin" />
      return <Clock className="size-3.5" />
    }

    const ACTIVITY_ICON_BG: Record<string, string> = {
      completed: "bg-emerald-500/10 text-emerald-600",
      failed: "bg-red-500/10 text-red-600",
      running: "bg-blue-500/10 text-blue-600",
      pending: "bg-slate-500/10 text-slate-600",
    }

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">数据概览</h1>
            <p className="mt-1 text-sm text-slate-500">关键词研究、内容生成、站内审计的实时统计</p>
          </div>
          <button
            onClick={load}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 shadow-sm
  transition-colors hover:bg-slate-50"
          >
            {loading ? <Loader2 className="size-4 animate-spin text-slate-400" /> : <RefreshCw className="size-4 text-slate-400" />}
            刷新
          </button>
        </div>

        {error && (
          <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 ring-1 ring-red-100">加载失败: {error}</p>
        )}

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {kpis.map((k) => (
            <Card key={k.label} className="ring-slate-900/5">
              <CardContent className="space-y-3 py-4">
                <div className="flex items-center justify-between">
                  <p className="text-[13px] font-medium text-slate-500">{k.label}</p>
                  <span className={cn("flex size-8 items-center justify-center rounded-lg", k.iconBg)}>
                    <k.icon className="size-4" />
                  </span>
                </div>
                <p className="text-3xl font-semibold tracking-tight text-slate-900">{k.value}</p>
                <p className="text-xs text-slate-400">{k.sub}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2 ring-slate-900/5">
            <CardHeader>
              <div className="flex w-full flex-wrap items-center justify-between gap-3">
                <CardTitle>近 14 天任务趋势</CardTitle>
                <div className="flex items-center gap-3 text-xs text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-[#7E67F6]" />全部任务
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-slate-300" />已完成
                  </span>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={trend} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <defs>
                      <linearGradient id="aiFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#7E67F6" stopOpacity={0.25} />
                        <stop offset="100%" stopColor="#7E67F6" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="organicFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#CBD5E1" stopOpacity={0.25} />
                        <stop offset="100%" stopColor="#CBD5E1" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#EEF0F6" vertical={false} />
                    <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#94A3B8" }} dy={6} />
                    <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#94A3B8" }} width={40} allowDecimals={false} />
                    <Tooltip content={<ChartTooltip />} />
                    <Area type="monotone" dataKey="completed" name="已完成" stroke="#CBD5E1" strokeWidth={2} fill="url(#organicFill)" />
                    <Area type="monotone" dataKey="total" name="全部任务" stroke="#7E67F6" strokeWidth={2} fill="url(#aiFill)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-1 ring-slate-900/5">
            <CardHeader>
              <CardTitle>任务状态分布</CardTitle>
            </CardHeader>
            <CardContent>
              {statusDist.length === 0 ? (
                <p className="flex h-56 items-center justify-center text-sm text-slate-400">暂无任务数据</p>
              ) : (
                <>
                  <div className="relative mx-auto h-40 w-40">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={statusDist}
                          dataKey="value"
                          nameKey="name"
                          innerRadius={52}
                          outerRadius={72}
                          paddingAngle={2}
                          strokeWidth={0}
                        >
                          {statusDist.map((s) => (
                            <Cell key={s.name} fill={s.color} />
                          ))}
                        </Pie>
                        <Tooltip content={<ChartTooltip />} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                      <span className="text-[11px] text-slate-400">任务总数</span>
                      <span className="text-xl font-semibold text-slate-900">{stats.total}</span>
                    </div>
                  </div>
                  <ul className="mt-4 space-y-1.5">
                    {statusDist.map((s) => (
                      <li key={s.name} className="flex items-center gap-2 text-[13px]">
                        <span className="size-2 shrink-0 rounded-full" style={{ background: s.color }} />
                        <span className="text-slate-500">{s.name}</span>
                        <span className="ml-auto font-semibold text-slate-900">{s.value}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-6 ring-slate-900/5">
            <CardHeader>
              <div className="flex w-full flex-wrap items-center justify-between gap-3">
                <CardTitle>关键词</CardTitle>
                <span className="flex items-center gap-1 text-xs font-medium text-slate-400">
                  按优先级排序 <ArrowRight className="size-3.5" />
                </span>
              </div>
            </CardHeader>
            <CardContent className="px-0">
              {topKeywords.length === 0 ? (
                <p className="px-5 py-10 text-center text-sm text-slate-400">暂无关键词,先到关键词研究页扩展一批</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[13px]">
                    <thead>
                      <tr className="border-y border-slate-100 text-left text-[11px] uppercase tracking-wide text-slate-400">
                        <th className="px-5 py-2 font-medium">关键词</th>
                        <th className="px-3 py-2 font-medium">意图</th>
                        <th className="px-3 py-2 font-medium">搜索量</th>
                        <th className="px-3 py-2 font-medium">优先级</th>
                        <th className="px-5 py-2 font-medium">状态</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {topKeywords.map((k) => (
                        <tr key={k.id} className="transition-colors hover:bg-slate-50/70">
                          <td className="max-w-[220px] truncate px-5 py-2.5 font-medium text-slate-900">{k.keyword}</td>
                          <td className="px-3 py-2.5">
                            {k.intent && (
                              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                {INTENT_LABEL[k.intent] ?? k.intent}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-mono text-slate-500">{k.searchVolume}</td>
                          <td className="px-3 py-2.5 font-mono text-slate-500">{k.priorityScore}</td>
                          <td className="px-5 py-2.5">
                            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">{k.status}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="xl:col-span-3 ring-slate-900/5">
            <CardHeader>
              <CardTitle>最近文章</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {recentArticles.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">暂无文章</p>
              ) : (
                recentArticles.map((a) => (
                  <div key={a.id} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 transition-colors hover:border-slate-200">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-slate-900">{a.title || "未命名文章"}</p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-400">
                        {a.status} · {a.modelName ? `${a.modelProvider ?? ""}/${a.modelName}` : "—"} · {fmtTime(a.createdAt)}
                      </p>
                    </div>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <Card className="xl:col-span-3 ring-slate-900/5">
            <CardHeader>
              <CardTitle>最近任务</CardTitle>
            </CardHeader>
            <CardContent>
              {recentTasks.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-400">暂无任务</p>
              ) : (
                <ul className="space-y-1">
                  {recentTasks.map((t) => {
                    const sm = statusMeta(t.status)
                    return (
                      <li key={t.id} className="flex gap-3 py-2">
                        <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg", ACTIVITY_ICON_BG[t.status] ??
  "bg-slate-500/10 text-slate-600")}>
                          <ActivityIcon status={t.status} />
                        </span>
                        <div className="min-w-0">
                          <p className="text-[13px] font-medium text-slate-800">{taskTypeLabel(t.taskType)}</p>
                          <p className="truncate text-xs text-slate-400">
                            #{t.id} · {sm.label} · {fmtTime(t.createdAt)}
                          </p>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="ring-slate-900/5">
          <CardHeader>
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <CardTitle>模型接入</CardTitle>
              <span className="flex items-center gap-1 text-xs font-medium text-slate-400">
                <Cpu className="size-3.5" /> 来自模型配置中心
              </span>
            </div>
          </CardHeader>
          <CardContent>
            {activeConfigs.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">暂无启用的模型配置</p>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
                {activeConfigs.map((c) => (
                  <div key={c.id} className="flex items-center gap-2.5 rounded-xl border border-slate-100 p-3">
                    <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold", PROVIDER_STYLE[c.provider] ??
  "bg-slate-100 text-slate-600")}>
                      {c.provider.slice(0, 2).toUpperCase()}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-slate-700">{c.provider}</p>
                      <p className="truncate text-[11px] text-slate-400">
                        {c.modelName} · {c.capability === "embed" ? "向量" : "对话"}{c.isDefault ? " · 默认" : ""}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    )
  }