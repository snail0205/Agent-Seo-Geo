import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Download,
  FileText,
  Link2,
  Loader2,
  Map,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api"
import { useProject } from "@/lib/project"

interface CountItem {
  key: string
  label: string
  count: number
}

interface ReportSummary {
  generatedAt: string
  days: number | null
  project: { id: number; name: string; domain: string | null } | null
  content: {
    articles: number
    published: number
    avgSeoScore: number
    seoScored: number
    byStatus: CountItem[]
    models: { model: string; count: number }[]
  }
  keywords: {
    total: number
    clusters: number
    /** 有真实 SERP 依据的关键词数(PRD 7.1);SearXNG 不可用时为 0 */
    serpGrounded?: number
    serpGroundedRatio?: number | null
    avgPriority: number
    avgVolume: number
    byIntent: CountItem[]
    topPriority: {
      keyword: string
      priorityScore: number
      intent: string | null
      intentLabel: string
      searchVolume: number
    }[]
  }
  geo: {
    audits: number
    geoCovered: number
    avgGeoScore: number
    avgSeoScore: number
    best: number | null
    worst: number | null
    coverage: number
    checks: { label: string; labelText: string; passed: number; total: number; rate: number }[]
  }
  citations: {
    total: number
    visible: number
    missing: number
    visibilityRate: number
    bySource: { source: string; total: number; visible: number; rate: number }[]
  }
  backlinks: {
    total: number
    live: number
    lost: number
    pending: number
    nofollow: number
    liveRate: number
    topDomains: { domain: string; count: number }[]
  }
  tasks: {
    total: number
    failed: number
    running: number
    fallbackCount: number
    avgDurationMs: number
    byType: {
      taskType: string
      label: string
      total: number
      failed: number
      fallbackCount: number
      avgDurationMs: number
    }[]
  }
}

const PERIODS: { value: number | null; label: string }[] = [
  { value: null, label: "全部" },
  { value: 7, label: "近 7 天" },
  { value: 30, label: "近 30 天" },
  { value: 90, label: "近 90 天" },
]

const EXPORTS: { format: "json" | "markdown" | "csv"; label: string }[] = [
  { format: "json", label: "JSON" },
  { format: "markdown", label: "Markdown" },
  { format: "csv", label: "CSV" },
]

const STATUS_COLORS: Record<string, string> = {
  published: "#10B981",
  approved: "#3B82F6",
  in_review: "#F59E0B",
  pending_review: "#F59E0B",
  rejected: "#EF4444",
  draft: "#94A3B8",
}

const CITATION_SOURCE_LABELS: Record<string, string> = {
  perplexity: "Perplexity",
  chatgpt: "ChatGPT Search",
  gemini: "Gemini",
  other: "其他",
}

function scoreColor(score: number): string {
  return score >= 80 ? "text-emerald-600" : score >= 60 ? "text-amber-600" : "text-red-600"
}

function rateColor(rate: number): string {
  return rate >= 80 ? "#10B981" : rate >= 60 ? "#F59E0B" : "#EF4444"
}

function fmtMs(ms: number): string {
  if (!ms) return "—"
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`
}

function MiniBar({
  label,
  value,
  total,
  color = "#7E67F6",
  display,
}: {
  label: string
  value: number
  total: number
  color?: string
  display?: string
}) {
  const width = total > 0 ? Math.max(2, Math.round((100 * value) / total)) : 0
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[13px]">
        <span className="truncate text-slate-600">{label}</span>
        <span className="ml-2 shrink-0 font-medium tabular-nums text-slate-900">{display ?? value}</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div className="h-full rounded-full" style={{ width: `${width}%`, backgroundColor: color }} />
      </div>
    </div>
  )
}

function Stat({ label, value, valueClass }: { label: string; value: string | number; valueClass?: string }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wide text-slate-400">{label}</p>
      <p className={cn("text-lg font-semibold tabular-nums text-slate-900", valueClass)}>{value}</p>
    </div>
  )
}

type KpiStatus = "pass" | "fail" | "insufficient_data"

interface KpiMetric {
  key: string
  name: string
  target: string
  actual: number | null
  unit: "ms" | "percent"
  status: KpiStatus
  samples: number
  basis: string
  details: Record<string, unknown>
}

interface KpiReport {
  generatedAt: string
  days: number | null
  project: { id: number; name: string } | null
  overall: {
    total: number
    pass: number
    fail: number
    insufficient: number
    verdict: "pass" | "fail" | "incomplete"
  }
  metrics: KpiMetric[]
  /** 合规与可信度(PRD 8.1 / PRD 11),刻意与 PRD 2.2 六项指标分开统计 */
  compliance?: {
    metrics: KpiMetric[]
    trustReasons: Array<{ key: string; label: string; count: number }>
    disclosures: Array<{ key: string; label: string; count: number }>
  }
}

const KPI_STATUS_META: Record<KpiStatus, { label: string; badge: string }> = {
  pass: { label: "通过", badge: "bg-emerald-50 text-emerald-700 ring-emerald-200/70" },
  fail: { label: "未通过", badge: "bg-red-50 text-red-700 ring-red-200/70" },
  // 「没数据」既不是通过也不是失败:不能让它悄悄算成达标
  insufficient_data: { label: "数据不足", badge: "bg-slate-100 text-slate-500 ring-slate-200/70" },
}

const KPI_VERDICT_META: Record<KpiReport["overall"]["verdict"], { label: string; badge: string }> = {
  pass: { label: "全部达标", badge: "bg-emerald-50 text-emerald-700 ring-emerald-200/70" },
  fail: { label: "存在未达标项", badge: "bg-red-50 text-red-700 ring-red-200/70" },
  incomplete: { label: "样本不足", badge: "bg-amber-50 text-amber-700 ring-amber-200/70" },
}

function fmtKpiValue(m: KpiMetric): string {
  if (m.actual == null) return "—"
  if (m.unit === "percent") return `${m.actual}%`
  return m.actual < 1000 ? `${m.actual}ms` : `${(m.actual / 1000).toFixed(1)}s`
}

export default function Reports() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [summary, setSummary] = useState<ReportSummary | null>(null)
  const [kpi, setKpi] = useState<KpiReport | null>(null)
  const [days, setDays] = useState<number | null>(null)
  const [exporting, setExporting] = useState<string | null>(null)

  const { currentProjectId } = useProject()

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const q = new URLSearchParams()
      if (currentProjectId) q.set("project_id", String(currentProjectId))
      if (days) q.set("days", String(days))
      // 成功指标与总览一起取:两者口径必须来自同一时刻,否则用户会看到"任务数不一样"
      const [s, k] = await Promise.all([
        api<ReportSummary>(`/api/reports/overview?${q.toString()}`),
        api<KpiReport>(`/api/reports/kpi?${q.toString()}`),
      ])
      setSummary(s)
      setKpi(k)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId, days])

  async function download(format: "json" | "markdown" | "csv") {
    setExporting(format)
    setError(null)
    try {
      const q = new URLSearchParams()
      if (currentProjectId) q.set("project_id", String(currentProjectId))
      if (days) q.set("days", String(days))
      q.set("format", format)
      const res = await api<{ filename: string; contentType: string; content: string }>(
        `/api/reports/export?${q.toString()}`,
      )
      const bom = res.contentType.includes("csv") ? "﻿" : ""
      const blob = new Blob([bom + res.content], { type: res.contentType })
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = res.filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setExporting(null)
    }
  }

  const hasData =
    !!summary &&
    (summary.keywords.total > 0 ||
      summary.content.articles > 0 ||
      summary.geo.audits > 0 ||
      summary.citations.total > 0 ||
      summary.backlinks.total > 0 ||
      summary.tasks.total > 0)

  const kpis = summary
    ? [
        {
          label: "关键词",
          value: summary.keywords.total,
          sub: `${summary.keywords.clusters} 个聚类 · 均优先级 ${summary.keywords.avgPriority}`,
          icon: Search,
          iconBg: "bg-sky-500/10 text-sky-600",
          valueClass: "text-slate-900",
        },
        {
          label: "文章",
          value: summary.content.articles,
          sub: `${summary.content.published} 篇已发布`,
          icon: FileText,
          iconBg: "bg-indigo-500/10 text-indigo-600",
          valueClass: "text-slate-900",
        },
        {
          label: "平均 SEO 分",
          value: summary.content.avgSeoScore,
          sub: `${summary.content.seoScored} 篇已评分`,
          icon: Sparkles,
          iconBg: "bg-[#7E67F6]/10 text-[#7E67F6]",
          valueClass: scoreColor(summary.content.avgSeoScore),
        },
        {
          label: "平均 GEO 分",
          value: summary.geo.avgGeoScore,
          sub: `${summary.geo.geoCovered} 份 GEO 审计`,
          icon: Map,
          iconBg: "bg-emerald-500/10 text-emerald-600",
          valueClass: scoreColor(summary.geo.avgGeoScore),
        },
        {
          label: "AI 引用可见率",
          value: `${summary.citations.visibilityRate}%`,
          sub: `${summary.citations.visible}/${summary.citations.total} 被引用`,
          icon: Bot,
          iconBg: "bg-violet-500/10 text-violet-600",
          valueClass: scoreColor(summary.citations.visibilityRate),
        },
        {
          label: "外链存活率",
          value: `${summary.backlinks.liveRate}%`,
          sub: `${summary.backlinks.live}/${summary.backlinks.total} 存活`,
          icon: Link2,
          iconBg: "bg-amber-500/10 text-amber-600",
          valueClass: scoreColor(summary.backlinks.liveRate),
        },
      ]
    : []

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">报表中心</h1>
          <p className="mt-1 text-sm text-slate-500">
            {summary?.project ? `${summary.project.name} · ` : ""}
            汇总关键词 / 内容 / GEO / 引用 / 外链 / 任务执行,可导出 JSON · Markdown · CSV
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm">
            {PERIODS.map((p) => (
              <button
                key={p.label}
                onClick={() => setDays(p.value)}
                className={cn(
                  "rounded-md px-2.5 py-1.5 text-[12px] font-medium transition-colors",
                  days === p.value ? "bg-slate-900 text-white" : "text-slate-500 hover:text-slate-900",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          {EXPORTS.map((e) => (
            <button
              key={e.format}
              onClick={() => download(e.format)}
              disabled={exporting !== null}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[13px] font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-50"
            >
              {exporting === e.format ? (
                <Loader2 className="size-3.5 animate-spin text-slate-400" />
              ) : (
                <Download className="size-3.5 text-slate-400" />
              )}
              {e.label}
            </button>
          ))}
          <button
            onClick={load}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50"
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin text-slate-400" />
            ) : (
              <RefreshCw className="size-4 text-slate-400" />
            )}
            刷新
          </button>
        </div>
      </div>

      {kpi && (
        <Card className="ring-slate-900/5">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>MVP 成功指标(PRD 2.2)</CardTitle>
            <span
              className={cn(
                "rounded-full px-2.5 py-1 text-[12px] font-medium ring-1",
                KPI_VERDICT_META[kpi.overall.verdict].badge,
              )}
            >
              {KPI_VERDICT_META[kpi.overall.verdict].label} · 通过 {kpi.overall.pass}/{kpi.overall.total}
              {kpi.overall.insufficient > 0 ? ` · 数据不足 ${kpi.overall.insufficient}` : ""}
            </span>
          </CardHeader>
          <CardContent className="space-y-2">
            {kpi.metrics.map((m) => (
              <div key={m.key} className="rounded-lg border border-slate-100 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-slate-700">{m.name}</span>
                  <span className="flex items-center gap-2 text-[12px]">
                    <span className="text-slate-400">目标 {m.target}</span>
                    <span className="font-mono tabular-nums text-slate-900">{fmtKpiValue(m)}</span>
                    <span
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1",
                        KPI_STATUS_META[m.status].badge,
                      )}
                    >
                      {KPI_STATUS_META[m.status].label}
                    </span>
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">{m.basis}</p>
                {typeof m.details.tailNote === "string" && (
                  <p className="mt-1 text-[11px] font-medium text-amber-600">提示:{m.details.tailNote}</p>
                )}
                {typeof m.details.lengthNote === "string" && (
                  <p className="mt-1 text-[11px] text-slate-400">{m.details.lengthNote}</p>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {kpi?.compliance && (
        <Card className="ring-slate-900/5">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>内容可信度与 AI 合规标记(PRD 8.1 / PRD 11)</CardTitle>
            <span className="text-[12px] text-slate-400">
              与上方六项成功指标分开统计,不参与「MVP 达标」判定
            </span>
          </CardHeader>
          <CardContent className="space-y-3">
            {kpi.compliance.metrics.map((m) => (
              <div key={m.key} className="rounded-lg border border-slate-100 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[13px] font-medium text-slate-700">{m.name}</span>
                  <span className="flex items-center gap-2 text-[12px]">
                    <span className="text-slate-400">目标 {m.target}</span>
                    <span className="font-mono tabular-nums text-slate-900">{fmtKpiValue(m)}</span>
                    <span
                      className={cn(
                        "rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1",
                        KPI_STATUS_META[m.status].badge,
                      )}
                    >
                      {KPI_STATUS_META[m.status].label}
                    </span>
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-400">{m.basis}</p>
              </div>
            ))}

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-lg border border-slate-100 p-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  低可信度原因分布
                </p>
                {kpi.compliance.trustReasons.length === 0 ? (
                  <p className="text-[12px] text-slate-400">暂无可信度扣分记录</p>
                ) : (
                  <ul className="space-y-1">
                    {kpi.compliance.trustReasons.map((r) => (
                      <li key={r.key} className="flex items-center justify-between text-[12px]">
                        <span className="text-slate-600">{r.label}</span>
                        <span className="font-mono tabular-nums text-slate-900">{r.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="rounded-lg border border-slate-100 p-3">
                <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                  发布披露方式分布
                </p>
                {kpi.compliance.disclosures.length === 0 ? (
                  <p className="text-[12px] text-slate-400">还没有发布记录</p>
                ) : (
                  <ul className="space-y-1">
                    {kpi.compliance.disclosures.map((d) => (
                      <li key={d.key} className="flex items-center justify-between text-[12px]">
                        <span className={cn(d.key === "none" ? "text-amber-600" : "text-slate-600")}>{d.label}</span>
                        <span className="font-mono tabular-nums text-slate-900">{d.count}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 ring-1 ring-red-100">加载失败: {error}</p>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        {kpis.map((k) => (
          <Card key={k.label} className="ring-slate-900/5">
            <CardContent className="space-y-2 py-4">
              <div className="flex items-center justify-between">
                <p className="text-[13px] font-medium text-slate-500">{k.label}</p>
                <span className={cn("flex size-7 items-center justify-center rounded-lg", k.iconBg)}>
                  <k.icon className="size-3.5" />
                </span>
              </div>
              <p className={cn("text-2xl font-semibold tracking-tight tabular-nums", k.valueClass)}>{k.value}</p>
              <p className="text-[11px] text-slate-400">{k.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {!loading && !hasData ? (
        <Card className="ring-slate-900/5">
          <CardContent className="flex flex-col items-center justify-center gap-3 py-16">
            <Sparkles className="size-8 text-slate-300" />
            <p className="text-sm font-medium text-slate-600">当前项目暂无报表数据</p>
            <p className="max-w-md text-center text-xs text-slate-400">
              运行关键词研究、文章生成、站内审计或导入引用 / 外链数据后,这里会自动汇总成报表。
            </p>
            <div className="mt-1 flex flex-wrap justify-center gap-2">
              <Link
                to="/keywords"
                className="flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-[13px] font-medium text-white transition-colors hover:bg-slate-800"
              >
                关键词研究 <ArrowRight className="size-3.5" />
              </Link>
              <Link
                to="/audit"
                className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-50"
              >
                站内审计 <ArrowRight className="size-3.5" />
              </Link>
            </div>
          </CardContent>
        </Card>
      ) : (
        summary && (
          <>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card className="ring-slate-900/5">
                <CardHeader>
                  <CardTitle>内容生产</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    <Stat label="文章" value={summary.content.articles} />
                    <Stat label="已发布" value={summary.content.published} />
                    <Stat
                      label="平均 SEO"
                      value={summary.content.avgSeoScore}
                      valueClass={scoreColor(summary.content.avgSeoScore)}
                    />
                  </div>
                  {summary.content.byStatus.length ? (
                    <div className="space-y-2.5">
                      {summary.content.byStatus.map((s) => (
                        <MiniBar
                          key={s.key}
                          label={s.label}
                          value={s.count}
                          total={summary.content.articles}
                          color={STATUS_COLORS[s.key] ?? "#94A3B8"}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">暂无文章</p>
                  )}
                  {summary.content.models.length > 0 && (
                    <div className="space-y-2 border-t border-slate-100 pt-3">
                      <p className="text-[11px] uppercase tracking-wide text-slate-400">生成模型分布</p>
                      {summary.content.models.map((m) => (
                        <MiniBar
                          key={m.model}
                          label={m.model}
                          value={m.count}
                          total={summary.content.articles}
                          color="#94A3B8"
                        />
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="ring-slate-900/5">
                <CardHeader>
                  <CardTitle>关键词</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    <Stat label="关键词" value={summary.keywords.total} />
                    <Stat label="聚类" value={summary.keywords.clusters} />
                    <Stat label="均搜索量" value={summary.keywords.avgVolume.toLocaleString()} />
                  </div>
                  <p
                    className="rounded-md bg-muted/40 px-3 py-2 text-[12px] text-slate-600"
                    title="source=serp 表示该词命中了真实搜索结果的语料;比例掉到 0 通常意味着 SearXNG 没起来,扩展退化成纯模型估算"
                  >
                    SERP 依据:{summary.keywords.serpGrounded ?? 0} / {summary.keywords.total}
                    {summary.keywords.serpGroundedRatio != null && `(${summary.keywords.serpGroundedRatio}%)`}
                    {(summary.keywords.serpGrounded ?? 0) === 0 && summary.keywords.total > 0 && (
                      <span className="ml-1 font-medium text-amber-600">
                        · 采集层未生效,当前关键词均为模型估算
                      </span>
                    )}
                  </p>
                  {summary.keywords.byIntent.length ? (
                    <div className="space-y-2.5">
                      {summary.keywords.byIntent.map((i) => (
                        <MiniBar
                          key={i.key}
                          label={i.label}
                          value={i.count}
                          total={summary.keywords.total}
                          color="#0EA5E9"
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">暂无关键词</p>
                  )}
                  {summary.keywords.topPriority.length > 0 && (
                    <div className="border-t border-slate-100 pt-3">
                      <p className="mb-2 text-[11px] uppercase tracking-wide text-slate-400">高优先级关键词</p>
                      <table className="w-full text-[13px]">
                        <tbody className="divide-y divide-slate-100">
                          {summary.keywords.topPriority.map((k, i) => (
                            <tr key={`${k.keyword}-${i}`}>
                              <td className="max-w-[220px] truncate py-1.5 pr-2 font-medium text-slate-800">
                                {k.keyword}
                              </td>
                              <td className="py-1.5 pr-2 text-slate-500">{k.intentLabel}</td>
                              <td className="py-1.5 text-right font-mono text-slate-900">{k.priorityScore}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card className="ring-slate-900/5">
                <CardHeader>
                  <CardTitle>GEO 结构</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    <Stat
                      label="平均 GEO"
                      value={summary.geo.avgGeoScore}
                      valueClass={scoreColor(summary.geo.avgGeoScore)}
                    />
                    <Stat
                      label="最佳 / 最差"
                      value={summary.geo.geoCovered ? `${summary.geo.best} / ${summary.geo.worst}` : "—"}
                    />
                    <Stat
                      label="覆盖率"
                      value={`${summary.geo.coverage}%`}
                      valueClass={scoreColor(summary.geo.coverage)}
                    />
                  </div>
                  {summary.geo.geoCovered ? (
                    <div className="space-y-2.5">
                      {summary.geo.checks.map((c) => (
                        <MiniBar
                          key={c.label}
                          label={c.labelText}
                          value={c.rate}
                          total={100}
                          color={rateColor(c.rate)}
                          display={`${c.rate}% (${c.passed}/${c.total})`}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">暂无带 GEO 数据的审计报告,到「Technical SEO」运行一次审计。</p>
                  )}
                </CardContent>
              </Card>

              <Card className="ring-slate-900/5">
                <CardHeader>
                  <CardTitle>AI 引用可见性</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-3 gap-3">
                    <Stat
                      label="可见率"
                      value={`${summary.citations.visibilityRate}%`}
                      valueClass={scoreColor(summary.citations.visibilityRate)}
                    />
                    <Stat label="被引用" value={summary.citations.visible} />
                    <Stat label="缺失" value={summary.citations.missing} />
                  </div>
                  {summary.citations.bySource.length ? (
                    <div className="space-y-2.5">
                      {summary.citations.bySource.map((s) => (
                        <MiniBar
                          key={s.source}
                          label={CITATION_SOURCE_LABELS[s.source] ?? s.source}
                          value={s.rate}
                          total={100}
                          color={rateColor(s.rate)}
                          display={`${s.rate}% (${s.visible}/${s.total})`}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      暂无引用记录,到「AI Citations」记录一次 AI 搜索引用。
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card className="ring-slate-900/5">
                <CardHeader>
                  <CardTitle>外链健康</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-4 gap-3">
                    <Stat label="总数" value={summary.backlinks.total} />
                    <Stat label="存活" value={summary.backlinks.live} valueClass="text-emerald-600" />
                    <Stat label="丢失" value={summary.backlinks.lost} valueClass="text-red-600" />
                    <Stat
                      label="存活率"
                      value={`${summary.backlinks.liveRate}%`}
                      valueClass={scoreColor(summary.backlinks.liveRate)}
                    />
                  </div>
                  {summary.backlinks.topDomains.length > 0 ? (
                    <div className="space-y-2.5 border-t border-slate-100 pt-3">
                      <p className="text-[11px] uppercase tracking-wide text-slate-400">来源域名 Top 5</p>
                      {summary.backlinks.topDomains.map((d) => (
                        <MiniBar
                          key={d.domain}
                          label={d.domain}
                          value={d.count}
                          total={summary.backlinks.total}
                          color="#F59E0B"
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">暂无外链</p>
                  )}
                </CardContent>
              </Card>

              <Card className="ring-slate-900/5">
                <CardHeader>
                  <CardTitle>任务执行</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-4 gap-3">
                    <Stat label="任务" value={summary.tasks.total} />
                    <Stat
                      label="失败"
                      value={summary.tasks.failed}
                      valueClass={summary.tasks.failed > 0 ? "text-red-600" : "text-slate-900"}
                    />
                    <Stat label="回退" value={summary.tasks.fallbackCount} />
                    <Stat label="均耗时" value={fmtMs(summary.tasks.avgDurationMs)} />
                  </div>
                  {summary.tasks.byType.length > 0 ? (
                    <div className="overflow-x-auto border-t border-slate-100 pt-3">
                      <table className="w-full text-[13px]">
                        <thead>
                          <tr className="text-left text-[11px] uppercase tracking-wide text-slate-400">
                            <th className="pb-1.5 font-medium">类型</th>
                            <th className="pb-1.5 text-right font-medium">总数</th>
                            <th className="pb-1.5 text-right font-medium">失败</th>
                            <th className="pb-1.5 text-right font-medium">回退</th>
                            <th className="pb-1.5 text-right font-medium">均耗时</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {summary.tasks.byType.map((t) => (
                            <tr key={t.taskType}>
                              <td className="py-1.5 pr-2 font-medium text-slate-800">{t.label}</td>
                              <td className="py-1.5 text-right font-mono text-slate-600">{t.total}</td>
                              <td
                                className={cn(
                                  "py-1.5 text-right font-mono",
                                  t.failed > 0 ? "text-red-600" : "text-slate-400",
                                )}
                              >
                                {t.failed}
                              </td>
                              <td className="py-1.5 text-right font-mono text-slate-600">{t.fallbackCount}</td>
                              <td className="py-1.5 text-right font-mono text-slate-600">{fmtMs(t.avgDurationMs)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="flex items-center gap-1.5 text-xs text-slate-400">
                      <AlertTriangle className="size-3.5" /> 暂无任务记录
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        )
      )}
    </div>
  )
}
