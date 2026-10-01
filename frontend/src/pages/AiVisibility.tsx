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
import {
  ArrowRight,
  Bot,
  CheckCircle2,
  ExternalLink,
  Gauge,
  Loader2,
  // lucide 的 Map 图标与全局 Map 构造器同名,这里用别名避免遮蔽(否则 new Map() 会被解析成图标)
  Map as MapIcon,
  RefreshCw,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  XCircle,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api"
import { useProject } from "@/lib/project"

/**
 * AI Visibility:把本产品真实拥有的「生成式搜索可见性」信号汇总到一页。
 *
 * 数据全部来自既有接口,没有任何本地估算或占位数字:
 *  - AI 引用可见性   GET /api/citations/stats + GET /api/citations
 *  - GEO 结构健康度  GET /api/audits/geo-summary
 *  - AI 内容产出与合规 GET /api/reports/overview + GET /api/reports/kpi
 *
 * 三个板块各自独立加载(allSettled):某个模块挂掉或 403 时,其余板块仍然可用 ——
 * 一整页因为一个接口失败而全白,是比"少一块"更糟的体验。
 */

interface CitationRow {
  id: number
  source: string
  query: string
  citedUrl: string | null
  snippet: string | null
  status: string
  foundAt: string | null
  createdAt: string | null
}

interface CitationStats {
  total: number
  visible: number
  missing: number
  visibilityRate: number
  bySource: Array<{ source: string; total: number; visible: number; rate: number }>
  topUrls: Array<{ url: string; count: number }>
}

interface GeoCheck {
  label: string
  ok: boolean
  detail: string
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
  trend: Array<{ date: string; avgScore: number | null; count: number }>
  recent: Array<{
    id: number
    url: string | null
    seoScore: number
    geoScore: number
    checks: GeoCheck[]
    createdAt: string
  }>
}

interface CountItem {
  key: string
  label: string
  count: number
}

interface ReportSummary {
  generatedAt: string
  project: { id: number; name: string; domain: string | null } | null
  content: {
    articles: number
    published: number
    avgSeoScore: number
    seoScored: number
    byStatus: CountItem[]
    models: Array<{ model: string; count: number }>
  }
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
  overall: {
    total: number
    pass: number
    fail: number
    insufficient: number
    verdict: "pass" | "fail" | "incomplete"
  }
  metrics: KpiMetric[]
  compliance: {
    metrics: KpiMetric[]
    trustReasons: CountItem[]
    disclosures: CountItem[]
  }
}

const SOURCE_LABELS: Record<string, string> = {
  perplexity: "Perplexity",
  chatgpt: "ChatGPT Search",
  gemini: "Gemini",
  other: "其他",
}

const GEO_LABELS: Record<string, string> = {
  answer_block: "直接答案块",
  list_structure: "列表结构",
  table_structure: "表格结构",
  faq_structure: "FAQ 结构",
  schema_jsonld: "JSON-LD Schema",
}

const STATUS_META: Record<string, { label: string; badge: string }> = {
  visible: { label: "可见", badge: "bg-emerald-100 text-emerald-700" },
  missing: { label: "缺失", badge: "bg-red-100 text-red-700" },
}

const ARTICLE_STATUS_COLORS: Record<string, string> = {
  published: "#10B981",
  approved: "#3B82F6",
  in_review: "#F59E0B",
  pending_review: "#F59E0B",
  rejected: "#EF4444",
  draft: "#94A3B8",
}

const KPI_STATUS_META: Record<KpiStatus, { label: string; badge: string }> = {
  pass: { label: "通过", badge: "bg-emerald-50 text-emerald-700 ring-emerald-200/70" },
  fail: { label: "未通过", badge: "bg-red-50 text-red-700 ring-red-200/70" },
  // 「没数据」既不是通过也不是失败:不能让它悄悄算成达标
  insufficient_data: { label: "数据不足", badge: "bg-slate-100 text-slate-500 ring-slate-200/70" },
}

function sourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source
}

function statusMeta(status: string): { label: string; badge: string } {
  return STATUS_META[status] ?? { label: status, badge: "bg-slate-100 text-slate-600" }
}

function scoreColor(score: number): string {
  return score >= 80 ? "text-emerald-600" : score >= 60 ? "text-amber-600" : "text-red-600"
}

function rateBarColor(rate: number): string {
  return rate >= 80 ? "#10B981" : rate >= 50 ? "#F59E0B" : "#EF4444"
}

function fmtTime(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fmtFull(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
}

function truncate(s: string, n = 48): string {
  return s.length > n ? s.slice(0, n) + "…" : s
}

function fmtKpiValue(m: KpiMetric): string {
  if (m.actual == null) return "—"
  if (m.unit === "percent") return `${m.actual}%`
  return m.actual < 1000 ? `${m.actual}ms` : `${(m.actual / 1000).toFixed(1)}s`
}

function kpiValueClass(m: KpiMetric | null): string {
  if (!m || m.actual == null) return "text-slate-400"
  if (m.status === "pass") return "text-emerald-600"
  if (m.status === "fail") return "text-red-600"
  return "text-slate-900"
}

/** allSettled 结果 → { 数据, 错误 }:data 为 null 也算错误,不能静默渲染成「空」 */
function take<T>(r: PromiseSettledResult<T | null>): { value: T | null; error: string | null } {
  if (r.status === "rejected") {
    return { value: null, error: r.reason instanceof Error ? r.reason.message : String(r.reason) }
  }
  if (r.value == null) return { value: null, error: "接口未返回数据" }
  return { value: r.value, error: null }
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

/** 率类横向条形图的 tooltip(引用来源 / GEO 结构检查共用) */
function RateTooltip({
  active,
  payload,
  numeratorLabel,
}: {
  active?: boolean
  payload?: Array<{ payload?: { name: string; rate: number; numerator: number; denominator: number } }>
  numeratorLabel?: string
}) {
  if (!active || !payload?.length) return null
  const item = payload[0]?.payload
  if (!item) return null
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-slate-900">{item.name}</p>
      <p className="text-slate-500">
        比率 <span className="font-medium text-slate-900">{item.rate}%</span> ({item.numerator}/{item.denominator}{" "}
        {numeratorLabel ?? ""})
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
  if (!item) return null
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-slate-900">{label}</p>
      <p className="text-slate-500">
        平均 GEO 分{" "}
        <span className="font-medium text-slate-900">{item.avgScore == null ? "无样本" : item.avgScore}</span>
      </p>
      <p className="text-slate-500">
        审计数 <span className="font-medium text-slate-900">{item.count}</span>
      </p>
    </div>
  )
}

function CountTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: Array<{ payload?: { name: string; count: number } }>
}) {
  if (!active || !payload?.length) return null
  const item = payload[0]?.payload
  if (!item) return null
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-slate-900">{item.name}</p>
      <p className="text-slate-500">
        发布次数 <span className="font-medium text-slate-900">{item.count}</span>
      </p>
    </div>
  )
}

function SectionError({ message }: { message: string }) {
  return (
    <p className="rounded-lg bg-red-50 px-3 py-2 text-[12px] text-red-600 ring-1 ring-red-100">
      本板块加载失败: {message}
    </p>
  )
}

function EmptyState({
  icon: Icon,
  title,
  hint,
  to,
  toLabel,
}: {
  icon: typeof Sparkles
  title: string
  hint: string
  to: string
  toLabel: string
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-5 py-14">
      <Icon className="size-8 text-slate-300" />
      <p className="text-sm font-medium text-slate-600">{title}</p>
      <p className="max-w-md text-center text-xs text-slate-400">{hint}</p>
      <Link
        to={to}
        className="mt-1 flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-2 text-[13px] font-medium text-white transition-colors hover:bg-slate-800"
      >
        {toLabel} <ArrowRight className="size-3.5" />
      </Link>
    </div>
  )
}

export default function AiVisibility() {
  const [loading, setLoading] = useState(true)
  const [citationStats, setCitationStats] = useState<CitationStats | null>(null)
  const [citationRows, setCitationRows] = useState<CitationRow[]>([])
  const [geo, setGeo] = useState<GeoSummary | null>(null)
  const [report, setReport] = useState<ReportSummary | null>(null)
  const [kpi, setKpi] = useState<KpiReport | null>(null)
  const [errors, setErrors] = useState<{ citations: string | null; geo: string | null; content: string | null }>({
    citations: null,
    geo: null,
    content: null,
  })

  const { currentProjectId } = useProject()

  async function load() {
    setLoading(true)
    const q = currentProjectId ? `?project_id=${currentProjectId}` : ""
    try {
      const [csRes, clRes, geoRes, ovRes, kpiRes] = await Promise.allSettled([
        api<CitationStats | null>(`/api/citations/stats${q}`),
        api<CitationRow[] | null>(`/api/citations${q}`),
        api<GeoSummary | null>(`/api/audits/geo-summary${q}`),
        api<ReportSummary | null>(`/api/reports/overview${q}`),
        api<KpiReport | null>(`/api/reports/kpi${q}`),
      ])

      const cs = take(csRes)
      const cl = take(clRes)
      const gs = take(geoRes)
      const ov = take(ovRes)
      const kp = take(kpiRes)

      setCitationStats(cs.value)
      setCitationRows(cl.value ?? [])
      setGeo(gs.value)
      setReport(ov.value)
      setKpi(kp.value)
      setErrors({
        // 引用板块两个接口取并集:任一失败都要说出来,不能只显示"暂无"
        citations: [cs.error, cl.error].filter(Boolean).join("; ") || null,
        geo: gs.error,
        content: [ov.error, kp.error].filter(Boolean).join("; ") || null,
      })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId])

  const complianceMetrics = kpi?.compliance?.metrics ?? []
  const disclosureMetric = complianceMetrics.find((m) => m.key === "ai_disclosure_coverage") ?? null
  const lowConfidenceMetric = complianceMetrics.find((m) => m.key === "low_confidence_rate") ?? null

  const hasCitations = (citationStats?.total ?? 0) > 0
  const hasGeo = (geo?.totalAudits ?? 0) > 0
  const hasContent =
    (report?.content.articles ?? 0) > 0 ||
    complianceMetrics.some((m) => m.samples > 0) ||
    (kpi?.compliance?.disclosures.length ?? 0) > 0

  const sourceData = useMemo(
    () =>
      (citationStats?.bySource ?? []).map((s) => ({
        source: s.source,
        name: sourceLabel(s.source),
        rate: s.rate,
        numerator: s.visible,
        denominator: s.total,
      })),
    [citationStats],
  )

  const checkData = useMemo(
    () =>
      (geo?.checks ?? []).map((c) => ({
        label: c.label,
        name: GEO_LABELS[c.label] ?? c.label,
        rate: c.rate,
        numerator: c.passed,
        denominator: c.total,
      })),
    [geo],
  )

  const disclosureData = useMemo(
    () =>
      (kpi?.compliance?.disclosures ?? []).map((d) => ({
        key: d.key,
        name: d.label,
        count: d.count,
      })),
    [kpi],
  )

  const recentCitations = useMemo(() => citationRows.slice(0, 8), [citationRows])
  const recentGeo = useMemo(() => (geo?.recent ?? []).slice(0, 8), [geo])

  const summaryCards = [
    {
      label: "AI 引用可见率",
      value: citationStats ? `${citationStats.visibilityRate}%` : "—",
      sub: citationStats ? `${citationStats.visible}/${citationStats.total} 条查询被引用` : "暂无引用记录",
      icon: Bot,
      iconBg: "bg-violet-500/10 text-violet-600",
      valueClass: citationStats ? scoreColor(citationStats.visibilityRate) : "text-slate-400",
    },
    {
      label: "GEO 结构覆盖率",
      value: geo ? `${geo.coverage}%` : "—",
      sub: geo ? `5 项结构检查 · ${geo.totalAudits} 份审计` : "暂无 GEO 审计",
      icon: ScanLine,
      iconBg: "bg-sky-500/10 text-sky-600",
      valueClass: geo ? scoreColor(geo.coverage) : "text-slate-400",
    },
    {
      label: "平均 GEO 分",
      value: geo ? geo.avgGeoScore : "—",
      sub: hasGeo ? `最佳 ${geo?.best} / 最差 ${geo?.worst}` : "暂无评分样本",
      icon: MapIcon,
      iconBg: "bg-[#7E67F6]/10 text-[#7E67F6]",
      valueClass: geo ? scoreColor(geo.avgGeoScore) : "text-slate-400",
    },
    {
      label: "发布披露覆盖率",
      value: disclosureMetric ? fmtKpiValue(disclosureMetric) : "—",
      sub: disclosureMetric
        ? `目标 ${disclosureMetric.target} · ${disclosureMetric.samples} 篇已发布 AI 内容`
        : "还没有已发布的 AI 内容",
      icon: ShieldCheck,
      iconBg: "bg-emerald-500/10 text-emerald-600",
      valueClass: kpiValueClass(disclosureMetric),
    },
    {
      label: "低可信度内容占比",
      value: lowConfidenceMetric ? fmtKpiValue(lowConfidenceMetric) : "—",
      sub: lowConfidenceMetric
        ? `目标 ${lowConfidenceMetric.target} · ${lowConfidenceMetric.samples} 篇已评分`
        : "还没有可信度评分",
      icon: ShieldAlert,
      iconBg: "bg-amber-500/10 text-amber-600",
      valueClass: kpiValueClass(lowConfidenceMetric),
    },
  ]

  const generatedAt = report?.generatedAt ?? kpi?.generatedAt ?? null
  const trustReasons = kpi?.compliance?.trustReasons ?? []
  const maxTrustReason = Math.max(1, ...trustReasons.map((r) => r.count))
  /** 首屏还没拿到任何数据时不要渲染"暂无数据"式空态 —— 那会把"正在加载"说成"没有" */
  const firstLoad = loading && !citationStats && !geo && !report && !kpi

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">AI 可见性</h1>
          <p className="mt-1 text-sm text-slate-500">
            {report?.project ? `${report.project.name} · ` : ""}
            汇总生成式搜索(AI 引用)、GEO 结构与 AI 内容合规三块真实信号,数据全部来自既有接口,不做估算
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {generatedAt && (
            <p className="text-[12px] text-slate-400">
              报表生成时间 <span className="font-mono text-slate-500">{fmtFull(generatedAt)}</span>
            </p>
          )}
          <Link
            to="/reports"
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50"
          >
            报表中心 <ArrowRight className="size-3.5 text-slate-400" />
          </Link>
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-50"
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

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-5">
        {summaryCards.map((k) => (
          <Card key={k.label} className="ring-slate-900/5">
            <CardContent className="space-y-2 py-4">
              <div className="flex items-center justify-between">
                <p className="text-[13px] font-medium text-slate-500">{k.label}</p>
                <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-lg", k.iconBg)}>
                  <k.icon className="size-3.5" />
                </span>
              </div>
              <p className={cn("text-2xl font-semibold tracking-tight tabular-nums", k.valueClass)}>{k.value}</p>
              <p className="text-[11px] text-slate-400">{k.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {firstLoad ? (
        <Card className="ring-slate-900/5">
          <CardContent className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
            <Loader2 className="size-4 animate-spin" /> 正在汇总 AI 引用 / GEO 结构 / 内容合规数据…
          </CardContent>
        </Card>
      ) : (
        <>
        {/* ---------- 板块 1:AI 引用可见性 ---------- */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
              <Bot className="size-4 text-violet-500" /> AI 引用可见性
            </h2>
            <span className="text-[12px] text-slate-400">
              被 Perplexity / ChatGPT Search / Gemini 等生成式搜索引用的情况
            </span>
          </div>

          {errors.citations && <SectionError message={errors.citations} />}

          {!hasCitations ? (
            <Card className="ring-slate-900/5">
              <CardContent className="px-0">
                <EmptyState
                  icon={Bot}
                  title="还没有引用记录"
                  hint="向 AI 搜索提问后,把你的查询与是否被引用登记下来,这里会显示各来源的可见率与最近记录。"
                  to="/citations"
                  toLabel="去 AI Citations 登记"
                />
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <Card className="ring-slate-900/5 lg:col-span-1">
                <CardHeader>
                  <CardTitle>各来源可见率</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={sourceData} layout="vertical" margin={{ top: 4, right: 36, left: 8, bottom: 4 }}>
                        <CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="#EEF0F6" />
                        <XAxis type="number" domain={[0, 100]} hide />
                        <YAxis
                          type="category"
                          dataKey="name"
                          width={104}
                          tickLine={false}
                          axisLine={false}
                          tick={{ fontSize: 12, fill: "#64748B" }}
                        />
                        <Tooltip cursor={{ fill: "#F8FAFC" }} content={<RateTooltip numeratorLabel="被引用" />} />
                        <Bar dataKey="rate" radius={[0, 4, 4, 0]} barSize={16}>
                          {sourceData.map((s) => (
                            <Cell key={s.source} fill={rateBarColor(s.rate)} />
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
                  <p className="mt-2 text-[11px] text-slate-400">
                    可见率 = 该来源下被引用的查询数 / 登记的查询数;分母很小(&lt;5)时比例波动很大,仅供参考。
                  </p>
                </CardContent>
              </Card>

              <Card className="ring-slate-900/5 lg:col-span-2">
                <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                  <CardTitle>最近引用记录</CardTitle>
                  <Link
                    to="/citations"
                    className="flex items-center gap-1 text-[12px] font-medium text-[#7E67F6] hover:underline"
                  >
                    全部记录 <ArrowRight className="size-3" />
                  </Link>
                </CardHeader>
                <CardContent className="px-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[13px]">
                      <thead>
                        <tr className="border-y border-slate-100 text-[11px] uppercase tracking-wide text-slate-400">
                          <th className="px-5 py-2 font-medium">来源</th>
                          <th className="px-3 py-2 font-medium">查询语句</th>
                          <th className="px-3 py-2 font-medium">被引用页面</th>
                          <th className="px-3 py-2 font-medium">状态</th>
                          <th className="px-5 py-2 font-medium">时间</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {recentCitations.map((r) => {
                          const st = statusMeta(r.status)
                          return (
                            <tr key={r.id} className="transition-colors hover:bg-slate-50/70">
                              <td className="px-5 py-2.5 text-slate-600">{sourceLabel(r.source)}</td>
                              <td className="max-w-[220px] px-3 py-2.5">
                                <p className="truncate text-slate-800" title={r.query}>
                                  {truncate(r.query, 32)}
                                </p>
                              </td>
                              <td className="max-w-[200px] px-3 py-2.5">
                                {r.citedUrl ? (
                                  <a
                                    href={r.citedUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="flex items-center gap-1 text-[#7E67F6] hover:underline"
                                    title={r.citedUrl}
                                  >
                                    <span className="truncate">{truncate(r.citedUrl, 28)}</span>
                                    <ExternalLink className="size-3 shrink-0" />
                                  </a>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5">
                                <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", st.badge)}>
                                  {st.label}
                                </span>
                              </td>
                              <td className="px-5 py-2.5 text-slate-400">{fmtTime(r.foundAt ?? r.createdAt)}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  {citationRows.length > recentCitations.length && (
                    <p className="px-5 pt-2 text-[11px] text-slate-400">
                      仅显示最近 {recentCitations.length} 条(共 {citationRows.length} 条)
                    </p>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
        </section>

        {/* ---------- 板块 2:GEO 结构健康度 ---------- */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
              <ScanLine className="size-4 text-sky-500" /> GEO 结构健康度
            </h2>
            <span className="text-[12px] text-slate-400">答案块 / 列表 / 表格 / FAQ / JSON-LD 的覆盖率与趋势</span>
          </div>

          {errors.geo && <SectionError message={errors.geo} />}

          {!hasGeo ? (
            <Card className="ring-slate-900/5">
              <CardContent className="px-0">
                <EmptyState
                  icon={ScanLine}
                  title="还没有带 GEO 数据的审计报告"
                  hint="到「Technical SEO」对页面或 URL 运行一次审计,系统会自动计算 5 项 GEO 结构得分并汇总到这里。"
                  to="/audit"
                  toLabel="去运行站内审计"
                />
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <Card className="ring-slate-900/5 lg:col-span-2">
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                    <CardTitle>近 14 天平均 GEO 分</CardTitle>
                    <Link
                      to="/geo"
                      className="flex items-center gap-1 text-[12px] font-medium text-[#7E67F6] hover:underline"
                    >
                      GEO 性能页 <ArrowRight className="size-3" />
                    </Link>
                  </CardHeader>
                  <CardContent>
                    <div className="h-60">
                      <ResponsiveContainer width="100%" height="100%">
                        <AreaChart data={geo?.trend ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                          <defs>
                            <linearGradient id="aiVisGeoFill" x1="0" y1="0" x2="0" y2="1">
                              <stop offset="0%" stopColor="#7E67F6" stopOpacity={0.25} />
                              <stop offset="100%" stopColor="#7E67F6" stopOpacity={0} />
                            </linearGradient>
                          </defs>
                          <CartesianGrid strokeDasharray="3 3" stroke="#EEF0F6" vertical={false} />
                          <XAxis
                            dataKey="date"
                            tickLine={false}
                            axisLine={false}
                            tick={{ fontSize: 12, fill: "#94A3B8" }}
                            dy={6}
                          />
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
                            fill="url(#aiVisGeoFill)"
                          />
                        </AreaChart>
                      </ResponsiveContainer>
                    </div>
                    <p className="mt-2 text-[11px] text-slate-400">
                      只统计带 geo.checks 的报告;当天没有审计的日期不连线(不补 0,避免把"没测"画成"分数低")。
                    </p>
                  </CardContent>
                </Card>

                <Card className="ring-slate-900/5 lg:col-span-1">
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
                          <Tooltip cursor={{ fill: "#F8FAFC" }} content={<RateTooltip numeratorLabel="通过" />} />
                          <Bar dataKey="rate" radius={[0, 4, 4, 0]} barSize={14}>
                            {checkData.map((c) => (
                              <Cell key={c.label} fill={rateBarColor(c.rate)} />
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
                        {recentGeo.map((r) => {
                          const byLabel = new Map(r.checks.map((c) => [c.label, c.ok]))
                          return (
                            <tr key={r.id} className="transition-colors hover:bg-slate-50/70">
                              <td className="max-w-[240px] truncate px-5 py-2.5 font-medium text-slate-900">
                                {r.url || `报告 #${r.id}`}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-slate-500">{r.seoScore}</td>
                              <td className={cn("px-3 py-2.5 font-mono font-semibold", scoreColor(r.geoScore))}>
                                {r.geoScore}
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="flex flex-wrap gap-1">
                                  {Object.keys(GEO_LABELS).map((label) => {
                                    const ok = byLabel.get(label)
                                    return (
                                      <span
                                        key={label}
                                        className={cn(
                                          "flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                                          ok ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-400",
                                        )}
                                      >
                                        {ok ? <CheckCircle2 className="size-3" /> : <XCircle className="size-3" />}
                                        {GEO_LABELS[label]}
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
                </CardContent>
              </Card>
            </>
          )}
        </section>

        {/* ---------- 板块 3:AI 内容产出与合规 ---------- */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900">
              <ShieldCheck className="size-4 text-emerald-500" /> AI 内容产出与合规
            </h2>
            <span className="text-[12px] text-slate-400">披露覆盖率(PRD 11)与低可信度比例(PRD 8.1)</span>
          </div>

          {errors.content && <SectionError message={errors.content} />}

          {!hasContent ? (
            <Card className="ring-slate-900/5">
              <CardContent className="px-0">
                <EmptyState
                  icon={Sparkles}
                  title="还没有可评估的 AI 内容产出"
                  hint="披露覆盖率的分母是「已对外发布过的 AI 生成文章」,低可信度比例的分母是「有可信度评分的文章」。先生成并发布内容,这里才会出现口径明确的数字。"
                  to="/content"
                  toLabel="去 Content Studio 生成"
                />
              </CardContent>
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <Card className="ring-slate-900/5 lg:col-span-1">
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                    <CardTitle>内容产出</CardTitle>
                    <Link
                      to="/library"
                      className="flex items-center gap-1 text-[12px] font-medium text-[#7E67F6] hover:underline"
                    >
                      文章库 <ArrowRight className="size-3" />
                    </Link>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid grid-cols-3 gap-3">
                      <Stat label="文章" value={report?.content.articles ?? 0} />
                      <Stat label="已发布" value={report?.content.published ?? 0} />
                      <Stat
                        label="平均 SEO"
                        value={report?.content.avgSeoScore ?? 0}
                        valueClass={scoreColor(report?.content.avgSeoScore ?? 0)}
                      />
                    </div>
                    {report && report.content.byStatus.length > 0 ? (
                      <div className="space-y-2.5 border-t border-slate-100 pt-3">
                        {report.content.byStatus.map((s) => (
                          <MiniBar
                            key={s.key}
                            label={s.label}
                            value={s.count}
                            total={report.content.articles}
                            color={ARTICLE_STATUS_COLORS[s.key] ?? "#94A3B8"}
                          />
                        ))}
                      </div>
                    ) : (
                      <p className="border-t border-slate-100 pt-3 text-xs text-slate-400">暂无文章状态分布</p>
                    )}
                  </CardContent>
                </Card>

                <Card className="ring-slate-900/5 lg:col-span-2">
                  <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
                    <CardTitle>合规与可信度口径</CardTitle>
                    {kpi && (
                      <span className="text-[12px] text-slate-400">
                        六项成功指标 通过 {kpi.overall.pass}/{kpi.overall.total}
                        {kpi.overall.insufficient > 0 ? ` · 数据不足 ${kpi.overall.insufficient}` : ""}
                      </span>
                    )}
                  </CardHeader>
                  <CardContent className="space-y-3">
                    {complianceMetrics.length === 0 ? (
                      <p className="text-xs text-slate-400">接口未返回合规指标</p>
                    ) : (
                      complianceMetrics.map((m) => (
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
                      ))
                    )}

                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="rounded-lg border border-slate-100 p-3">
                        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                          低可信度原因分布
                        </p>
                        {(kpi?.compliance?.trustReasons.length ?? 0) === 0 ? (
                          <p className="text-[12px] text-slate-400">暂无可信度扣分记录</p>
                        ) : (
                          <ul className="space-y-2">
                            {trustReasons.map((r) => (
                              <li key={r.key}>
                                <div className="flex items-center justify-between text-[12px]">
                                  <span className="text-slate-600">{r.label}</span>
                                  <span className="font-mono tabular-nums text-slate-900">{r.count}</span>
                                </div>
                                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                                  <div
                                    className="h-full rounded-full bg-amber-500"
                                    style={{ width: `${Math.max(2, Math.round((100 * r.count) / maxTrustReason))}%` }}
                                  />
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      <div className="rounded-lg border border-slate-100 p-3">
                        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                          发布披露方式分布
                        </p>
                        {disclosureData.length === 0 ? (
                          <p className="text-[12px] text-slate-400">
                            还没有成功的发布记录(仅统计 status=success 的推送)
                          </p>
                        ) : (
                          <ul className="space-y-1">
                            {disclosureData.map((d) => (
                              <li key={d.key} className="flex items-center justify-between text-[12px]">
                                <span className={cn(d.key === "none" ? "text-amber-600" : "text-slate-600")}>
                                  {d.name}
                                </span>
                                <span className="font-mono tabular-nums text-slate-900">{d.count}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {disclosureData.length > 0 && (
                <Card className="ring-slate-900/5">
                  <CardHeader>
                    <CardTitle>发布披露方式(按发布次数)</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="h-48">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={disclosureData}
                          layout="vertical"
                          margin={{ top: 4, right: 36, left: 8, bottom: 4 }}
                        >
                          <CartesianGrid horizontal={false} strokeDasharray="3 3" stroke="#EEF0F6" />
                          <XAxis type="number" hide allowDecimals={false} />
                          <YAxis
                            type="category"
                            dataKey="name"
                            width={132}
                            tickLine={false}
                            axisLine={false}
                            tick={{ fontSize: 12, fill: "#64748B" }}
                          />
                          <Tooltip cursor={{ fill: "#F8FAFC" }} content={<CountTooltip />} />
                          <Bar dataKey="count" radius={[0, 4, 4, 0]} barSize={16}>
                            {disclosureData.map((d) => (
                              <Cell key={d.key} fill={d.key === "none" ? "#F59E0B" : "#7E67F6"} />
                            ))}
                            <LabelList dataKey="count" position="right" style={{ fontSize: 11, fill: "#64748B" }} />
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <p className="mt-2 text-[11px] text-slate-400">
                      「未标注」的发布次数偏高说明有内容没带 AI 披露标记,可在文章库重新发布以注入披露。
                    </p>
                  </CardContent>
                </Card>
              )}
            </>
          )}
        </section>

        <Card className="ring-slate-900/5">
          <CardContent className="flex flex-wrap items-center gap-2 py-4 text-[12px] text-slate-400">
            <Gauge className="size-3.5" />
            本页只做汇总与跳转,不做二次计算:每个数字都能在 AI Citations / GEO 性能 / 报表中心找到同一口径的原始出处。
          </CardContent>
        </Card>
        </>
      )}
    </div>
  )
}
