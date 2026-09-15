import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import {
    Area,
    AreaChart,
    Bar,
    BarChart,
    CartesianGrid,
    Cell,
    LabelList,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
  } from "recharts"
import { ArrowRight, CheckCircle2, Loader2, RefreshCw, ScanLine, Sparkles, XCircle } from "lucide-react"
  import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
  import { cn } from "@/lib/utils"
  import { api } from "@/lib/api"
  import { useProject } from "@/lib/project"

  interface GeoCheck {
    label: string
    ok: boolean
    detail: string
  }

  interface GeoRecent {
    id: number
    url: string | null
    seoScore: number
    geoScore: number
    checks: GeoCheck[]
    createdAt: string
  }

  interface GeoCheckStat {
    label: string
    passed: number
    total: number
    rate: number
  }

  interface GeoSummary {
    totalAudits: number
    avgGeoScore: number
    best: number | null
    worst: number | null
    coverage: number
    checks: GeoCheckStat[]
    trend: { date: string; avgScore: number | null; count: number }[]
    recent: GeoRecent[]
  }

  const GEO_LABELS: Record<string, string> = {
    answer_block: "直接答案块",
    list_structure: "列表结构",
    table_structure: "表格结构",
    faq_structure: "FAQ 结构",
    schema_jsonld: "JSON-LD Schema",
  }

  function geoLabel(label: string): string {
    return GEO_LABELS[label] ?? label
  }

  function scoreText(score: number): string {
    return score >= 80 ? "优秀" : score >= 60 ? "待优化" : "需修复"
  }

  function scoreColor(score: number): string {
    return score >= 80 ? "text-emerald-600" : score >= 60 ? "text-amber-600" : "text-red-600"
  }

  function barColor(rate: number): string {
    return rate >= 80 ? "#10B981" : rate >= 60 ? "#F59E0B" : "#EF4444"
  }

  function fmtTime(iso: string): string {
    const d = new Date(iso)
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  function CheckTooltip({
    active,
    payload,
  }: {
    active?: boolean
    payload?: Array<{ payload?: { name: string; rate: number; passed: number; total: number } }>
  }) {
    if (!active || !payload?.length) return null
    const item = payload[0]?.payload
    if (!item) return null
    return (
      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
        <p className="mb-1 font-semibold text-slate-900">{item.name}</p>
        <p className="text-slate-500">
          通过率 <span className="font-medium text-slate-900">{item.rate}%</span> ({item.passed}/{item.total})
        </p>
      </div>
    )
  }

  function TrendTooltip({
    active,
    payload,
    label,
  }: {
    active?: boolean
    payload?: Array<{ payload?: { avgScore: number | null; count: number } }>
    label?: string
  }) {
    if (!active || !payload?.length) return null
    const item = payload[0]?.payload
    if (!item || item.avgScore == null) return null
    return (
      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
        <p className="mb-1 font-semibold text-slate-900">{label}</p>
        <p className="flex items-center justify-between gap-3 text-slate-500">
          <span className="flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-[#7E67F6]" />
            平均 GEO 分
          </span>
          <span className="font-medium text-slate-900">{item.avgScore}</span>
        </p>
        <p className="flex items-center justify-between gap-3 text-slate-500">
          <span>审计数</span>
          <span className="font-medium text-slate-900">{item.count}</span>
        </p>
      </div>
    )
  }

  export default function GeoPerformance() {
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [summary, setSummary] = useState<GeoSummary | null>(null)

    const { currentProjectId } = useProject()

    async function load() {
      setLoading(true)
      setError(null)
      try {
        const q = currentProjectId ? `?project_id=${currentProjectId}` : ""
        setSummary(await api<GeoSummary>(`/api/audits/geo-summary${q}`))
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

    const hasData = (summary?.totalAudits ?? 0) > 0

    const checkData = useMemo(
      () =>
        (summary?.checks ?? []).map((c) => ({
          label: c.label,
          name: geoLabel(c.label),
          rate: c.rate,
          passed: c.passed,
          total: c.total,
        })),
      [summary],
    )

    const kpis = [
      {
        label: "平均 GEO 得分",
        value: summary?.avgGeoScore ?? 0,
        sub: scoreText(summary?.avgGeoScore ?? 0),
        icon: Sparkles,
        iconBg: "bg-[#7E67F6]/10 text-[#7E67F6]",
        valueClass: scoreColor(summary?.avgGeoScore ?? 0),
      },
      {
        label: "结构覆盖率",
        value: summary?.coverage ?? 0,
        sub: "5 项检查平均通过率",
        icon: ScanLine,
        iconBg: "bg-sky-500/10 text-sky-600",
        valueClass: scoreColor(summary?.coverage ?? 0),
      },
      {
        label: "审计样本",
        value: summary?.totalAudits ?? 0,
        sub: "份 GEO 审计报告",
        icon: CheckCircle2,
        iconBg: "bg-emerald-500/10 text-emerald-600",
        valueClass: "text-slate-900",
      },
      {
        label: "最佳 / 最差",
        value: hasData ? `${summary?.best} / ${summary?.worst}` : "—",
        sub: "GEO 得分区间",
        icon: XCircle,
        iconBg: "bg-amber-500/10 text-amber-600",
        valueClass: "text-slate-900",
      },
    ]

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">GEO 性能</h1>
            <p className="mt-1 text-sm text-slate-500">
              面向 Perplexity / ChatGPT Search 的结构可见性:得分趋势与 5 项结构覆盖率
            </p>
          </div>
          <button
            onClick={load}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50"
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
                <p className={cn("text-3xl font-semibold tracking-tight", k.valueClass)}>{k.value}</p>
                <p className="text-xs text-slate-400">{k.sub}</p>
              </CardContent>
            </Card>
          ))}
        </div>

        {!loading && !hasData ? (
          <Card className="ring-slate-900/5">
            <CardContent className="flex flex-col items-center justify-center gap-3 py-16">
              <Sparkles className="size-8 text-slate-300" />
              <p className="text-sm font-medium text-slate-600">暂无 GEO 审计数据</p>
              <p className="max-w-md text-center text-xs text-slate-400">
                到「Technical SEO」对页面或 URL 运行一次审计,系统会自动计算 GEO 结构得分并汇总到这里。
              </p>
              <Link
                to="/audit"
                className="mt-1 flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-[13px] font-medium text-white transition-colors hover:bg-slate-800"
              >
                前往站内审计 <ArrowRight className="size-3.5" />
              </Link>
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <Card className="lg:col-span-2 ring-slate-900/5">
                <CardHeader>
                  <CardTitle>近 14 天 GEO 得分趋势</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={summary?.trend ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                        <defs>
                          <linearGradient id="geoFill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#7E67F6" stopOpacity={0.25} />
                            <stop offset="100%" stopColor="#7E67F6" stopOpacity={0} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#EEF0F6" vertical={false} />
                        <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#94A3B8" }} dy={6} />
                        <YAxis
                          domain={[0, 100]}
                          tickLine={false}
                          axisLine={false}
                          tick={{ fontSize: 12, fill: "#94A3B8" }}
                          width={40}
                        />
                        <Tooltip content={<TrendTooltip />} />
                        <Area
                          type="monotone"
                          dataKey="avgScore"
                          name="平均 GEO 分"
                          connectNulls
                          stroke="#7E67F6"
                          strokeWidth={2}
                          fill="url(#geoFill)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>

              <Card className="lg:col-span-1 ring-slate-900/5">
                <CardHeader>
                  <CardTitle>结构覆盖率</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={checkData} layout="vertical" margin={{ top: 4, right: 36, left: 8, bottom: 4 }}>
                        <CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="#EEF0F6" />
                        <XAxis type="number" domain={[0, 100]} hide />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={88}
                          tickLine={false}
                          axisLine={false}
                          tick={{ fontSize: 12, fill: "#64748B" }}
                        />
                        <Tooltip cursor={{ fill: "#F8FAFC" }} content={<CheckTooltip />} />
                        <Bar dataKey="rate" radius={[0, 4, 4, 0]} barSize={14}>
                          {checkData.map((c) => (
                            <Cell key={c.label} fill={barColor(c.rate)} />
                          ))}
                          <LabelList
                            dataKey="rate"
                            position="right"
                            formatter={(v: unknown) => `${v}%`}
                            style={{ fontSize: 11, fill: "#64748B" }}
                          />
                        </Bar>
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </CardContent>
              </Card>
            </div>

            <Card className="ring-slate-900/5">
              <CardHeader>
                <CardTitle>最近 GEO 审计</CardTitle>
              </CardHeader>
              <CardContent className="px-0">
                {summary && summary.recent.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                      <thead>
                        <tr className="border-y border-slate-100 text-left text-[11px] uppercase tracking-wide text-slate-400">
                          <th className="px-5 py-2 font-medium">页面</th>
                          <th className="px-3 py-2 font-medium">SEO 分</th>
                          <th className="px-3 py-2 font-medium">GEO 分</th>
                          <th className="px-3 py-2 font-medium">结构检查</th>
                          <th className="px-5 py-2 font-medium">时间</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {summary.recent.map((r) => {
                          const byLabel = new Map(r.checks.map((c) => [c.label, c.ok]))
                          return (
                            <tr key={r.id} className="transition-colors hover:bg-slate-50/70">
                              <td className="max-w-[260px] truncate px-5 py-2.5 font-medium text-slate-900">
                                {r.url || `报告 #${r.id}`}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-slate-500">{r.seoScore}</td>
                              <td className={cn("px-3 py-2.5 font-mono font-semibold", scoreColor(r.geoScore))}>{r.geoScore}</td>
                              <td className="px-3 py-2.5">
                                <div className="flex flex-wrap gap-1">
                                  {Object.keys(GEO_LABELS).map((label) => {
                                    const ok = byLabel.get(label)
                                    return (
                                      <span
                                        key={label}
                                        className={cn(
                                          "flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                                          ok
                                            ? "bg-emerald-50 text-emerald-700"
                                            : "bg-slate-100 text-slate-400",
                                        )}
                                      >
                                        {ok ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
                                        {geoLabel(label)}
                                      </span>
                                    )
                                  })}
                                </div>
                              </td>
                              <td className="px-5 py-2.5 text-slate-400">{fmtTime(r.createdAt)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="px-5 py-10 text-center text-sm text-slate-400">暂无审计记录</p>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    )
  }
