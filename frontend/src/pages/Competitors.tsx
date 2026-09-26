import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Users,
  XCircle,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api"
import { useProject } from "@/lib/project"

interface CompetitorRow {
  id: number
  url: string
  domain: string | null
  label: string | null
  status: string
  seoScore: number | null
  geoScore: number | null
  wordCount: number | null
  h2Count: number | null
  tables: number
  hasFaq: boolean
  lists: { ul: number; ol: number; li: number }
  images: { total: number; missing_alt: number }
  schemaTypes: string[]
  title: string | null
  keywords: Array<{ term: string; count: number }>
  errorMessage: string | null
  lastAnalyzedAt: string | null
  createdAt: string | null
}

interface CompetitorStats {
  total: number
  analyzed: number
  pending: number
  failed: number
  avgWordCount: number
  avgSeoScore: number
  avgGeoScore: number
  withTable: number
  withFaq: number
}

interface ComparisonRow {
  metric: string
  label: string
  unit: string
  own: number
  rivalBest: number
  rivalAvg: number
  verdict: string
}

interface GapItem {
  topic?: string
  covered_by?: string[]
  why?: string
  priority?: string
}

interface GapResult {
  taskId: number
  keyword: string | null
  ownUrl: string | null
  own: { url?: string; title?: string; word_count?: number; h2_count?: number; seo_score?: number; geo_score?: number } | null
  rivalCount: number
  rivals: Array<{ id: number; url: string; domain: string | null; label: string | null }>
  comparison: ComparisonRow[]
  uncoveredHeadings: Array<{ heading: string; domain: string | null }>
  gaps: GapItem[]
  outlineAdditions: string[]
  recommendations: string[]
  model: string | null
  provider: string | null
  latencyMs: number
  modelError: string | null
}

const STATUS_META: Record<string, { label: string; badge: string }> = {
  pending: { label: "待分析", badge: "bg-slate-100 text-slate-600" },
  analyzed: { label: "已分析", badge: "bg-emerald-100 text-emerald-700" },
  failed: { label: "分析失败", badge: "bg-red-100 text-red-700" },
}

const VERDICT_META: Record<string, { label: string; cls: string }> = {
  strong: { label: "领先", cls: "text-emerald-600" },
  ok: { label: "接近", cls: "text-amber-600" },
  weak: { label: "落后", cls: "text-red-600" },
}

const PRIORITY_META: Record<string, string> = {
  high: "bg-red-100 text-red-700",
  medium: "bg-amber-100 text-amber-700",
  low: "bg-slate-100 text-slate-600",
}

function statusMeta(status: string) {
  return STATUS_META[status] ?? { label: status, badge: "bg-slate-100 text-slate-600" }
}

function scoreCls(score: number | null) {
  if (score == null) return "text-slate-400"
  return score >= 80 ? "text-emerald-600" : score >= 50 ? "text-amber-600" : "text-red-600"
}

function fmt(d?: string | null) {
  if (!d) return "—"
  return new Date(d).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
}

function shortUrl(url: string, n = 46) {
  return url.length > n ? url.slice(0, n) + "…" : url
}

export default function Competitors() {
  const { currentProjectId } = useProject()
  const [rows, setRows] = useState<CompetitorRow[]>([])
  const [stats, setStats] = useState<CompetitorStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [form, setForm] = useState({ url: "", label: "" })
  const [keyword, setKeyword] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [busyIds, setBusyIds] = useState<number[]>([])
  const [analyzingAll, setAnalyzingAll] = useState(false)
  // 后台执行:交给 worker 逐个抓取分析,页面不阻塞
  const [asyncAnalyzeAll, setAsyncAnalyzeAll] = useState(false)
  const [analyzeNote, setAnalyzeNote] = useState<string | null>(null)

  const [gapUrl, setGapUrl] = useState("")
  const [gapLoading, setGapLoading] = useState(false)
  const [gapResult, setGapResult] = useState<GapResult | null>(null)
  const [gapError, setGapError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = currentProjectId ? `?project_id=${currentProjectId}` : ""
      const [list, st] = await Promise.all([
        api<CompetitorRow[]>(`/api/competitors${qs}`),
        api<CompetitorStats>(`/api/competitors/stats${qs}`),
      ])
      setRows(list)
      setStats(st)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [currentProjectId])

  useEffect(() => {
    void load()
  }, [load])

  const handleAdd = async () => {
    if (!form.url.trim()) {
      setFormError("请填写竞品页面 URL")
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      await api("/api/competitors", {
        method: "POST",
        body: JSON.stringify({
          url: form.url.trim(),
          label: form.label.trim() || undefined,
          project_id: currentProjectId ?? undefined,
        }),
      })
      setForm({ url: "", label: "" })
      await load()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e))
    } finally {
      setSubmitting(false)
    }
  }

  const handleAnalyze = async (id: number) => {
    setBusyIds((prev) => [...prev, id])
    setAnalyzeNote(null)
    try {
      await api(`/api/competitors/${id}/analyze`, {
        method: "POST",
        body: JSON.stringify({ keyword: keyword.trim() || undefined }),
      })
      await load()
    } catch (e) {
      setAnalyzeNote(e instanceof Error ? e.message : String(e))
      await load()
    } finally {
      setBusyIds((prev) => prev.filter((x) => x !== id))
    }
  }

  const handleAnalyzeAll = async () => {
    setAnalyzingAll(true)
    setAnalyzeNote(null)
    try {
      // 后台执行:批量分析是"逐个抓取 + 审计",竞品多时会跑很久
      if (asyncAnalyzeAll) {
        const enq = await api<{ taskId: number; queuePosition: number }>("/api/tasks", {
          method: "POST",
          body: JSON.stringify({
            task_type: "competitor_analyze_all",
            project_id: currentProjectId ?? undefined,
            payload: {
              project_id: currentProjectId ?? undefined,
              keyword: keyword.trim() || undefined,
            },
          }),
        })
        setAnalyzeNote(`已提交后台分析(任务 #${enq.taskId}),进度见「任务中心」`)
        return
      }
      const res = await api<{ total: number; succeeded: number; failed: number }>("/api/competitors/analyze-all", {
        method: "POST",
        body: JSON.stringify({ project_id: currentProjectId ?? undefined, keyword: keyword.trim() || undefined }),
      })
      setAnalyzeNote(`分析完成:成功 ${res.succeeded} 个,失败 ${res.failed} 个(共 ${res.total} 个)`)
      await load()
    } catch (e) {
      setAnalyzeNote(e instanceof Error ? e.message : String(e))
    } finally {
      setAnalyzingAll(false)
    }
  }

  const handleDelete = async (row: CompetitorRow) => {
    if (!window.confirm(`删除竞品 ${row.domain ?? row.url}?`)) return
    try {
      await api(`/api/competitors/${row.id}`, { method: "DELETE" })
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleGap = async () => {
    if (!gapUrl.trim()) {
      setGapError("请填写自有页面的 URL")
      return
    }
    if (!analyzed.length) {
      setGapError("请先完成至少一个竞品分析")
      return
    }
    setGapLoading(true)
    setGapError(null)
    try {
      const res = await api<GapResult>("/api/competitors/gap", {
        method: "POST",
        body: JSON.stringify({
          url: gapUrl.trim(),
          keyword: keyword.trim() || undefined,
          project_id: currentProjectId ?? undefined,
        }),
      })
      setGapResult(res)
    } catch (e) {
      setGapResult(null)
      setGapError(e instanceof Error ? e.message : String(e))
    } finally {
      setGapLoading(false)
    }
  }

  const analyzed = useMemo(() => rows.filter((r) => r.status === "analyzed"), [rows])

  const kpis = [
    { label: "竞品总数", value: stats?.total ?? 0, sub: `${stats?.analyzed ?? 0} 个已完成分析`, cls: "text-slate-900" },
    { label: "分析失败", value: stats?.failed ?? 0, sub: `${stats?.pending ?? 0} 个待分析`, cls: (stats?.failed ?? 0) > 0 ? "text-red-600" : "text-slate-900" },
    { label: "平均词数", value: stats?.avgWordCount ?? 0, sub: "已分析竞品正文长度", cls: "text-slate-900" },
    { label: "平均 GEO 分", value: stats?.avgGeoScore ?? 0, sub: `平均 SEO ${stats?.avgSeoScore ?? 0} 分`, cls: scoreCls(stats?.avgGeoScore ?? null) },
  ]

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">竞品分析</h1>
          <p className="mt-1 text-sm text-slate-500">
            抓取竞品页面结构,与自己的页面做内容缺口对比,找出该补的小节与结构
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
            <CardContent className="space-y-2 py-4">
              <p className="text-[13px] font-medium text-slate-500">{k.label}</p>
              <p className={cn("text-3xl font-semibold tracking-tight", k.cls)}>{k.value}</p>
              <p className="text-xs text-slate-400">{k.sub}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="ring-slate-900/5 lg:col-span-2">
          <CardHeader>
            <CardTitle>添加竞品</CardTitle>
            <CardDescription>
              填入竞品页面 URL(通常是同一个关键词下排名靠前的页面),添加后在列表里点「分析」抓取结构。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Input
              placeholder="https://example.com/best-running-shoes *"
              value={form.url}
              onChange={(e) => setForm({ ...form, url: e.target.value })}
              disabled={submitting}
            />
            <Input
              placeholder="备注标签(可选),如 排名第1 / 头部品牌"
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              disabled={submitting}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={handleAdd} disabled={submitting}>
                {submitting ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Plus className="mr-1 size-4" />}
                {submitting ? "添加中…" : "添加竞品"}
              </Button>
              <Input
                className="max-w-[220px]"
                placeholder="目标关键词(用于覆盖率)"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                disabled={analyzingAll}
              />
              <Button variant="outline" onClick={handleAnalyzeAll} disabled={analyzingAll || rows.length === 0}>
                {analyzingAll ? <Loader2 className="mr-1 size-4 animate-spin" /> : <RefreshCw className="mr-1 size-4" />}
                {analyzingAll ? "分析中…" : asyncAnalyzeAll ? "提交后台分析" : "全部分析"}
              </Button>
              <label className="flex items-center gap-1.5 text-xs text-slate-500">
                <input
                  type="checkbox"
                  className="size-3.5"
                  checked={asyncAnalyzeAll}
                  onChange={(e) => setAsyncAnalyzeAll(e.target.checked)}
                />
                后台执行
              </label>
              {formError && <p className="text-sm text-red-600">{formError}</p>}
            </div>
            {analyzeNote && <p className="text-xs text-slate-600">{analyzeNote}</p>}
          </CardContent>
        </Card>

        <Card className="ring-slate-900/5">
          <CardHeader>
            <CardTitle>竞品结构概览</CardTitle>
            <CardDescription>已分析竞品中具备该结构的数量</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-[13px]">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">含表格</span>
              <span className="font-semibold">{stats?.withTable ?? 0} / {stats?.analyzed ?? 0}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">含 FAQ</span>
              <span className="font-semibold">{stats?.withFaq ?? 0} / {stats?.analyzed ?? 0}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500">平均 H2 数</span>
              <span className="font-semibold">
                {analyzed.length
                  ? Math.round(analyzed.reduce((s, r) => s + (r.h2Count ?? 0), 0) / analyzed.length)
                  : 0}
              </span>
            </div>
            <p className="pt-1 text-xs text-slate-400">
              竞品普遍具备的结构,通常就是你页面该补的结构。
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="ring-slate-900/5">
        <CardHeader>
          <CardTitle>竞品列表</CardTitle>
          <CardDescription>共 {rows.length} 个竞品</CardDescription>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
              <div className="flex size-11 items-center justify-center rounded-2xl bg-[#7E67F6]/10 text-[#7E67F6]">
                <Users className="size-5" />
              </div>
              <p className="text-sm font-medium text-slate-700">还没有竞品</p>
              <p className="max-w-md text-xs text-slate-500">
                在上面填入同一目标关键词下排名靠前的页面 URL,添加后点击「分析」即可抓取它的标题结构、词数、表格/FAQ 等指标。
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b text-xs uppercase tracking-wide text-slate-400">
                  <tr>
                    <th className="py-2 pr-3 font-medium">竞品</th>
                    <th className="py-2 pr-3 font-medium">状态</th>
                    <th className="py-2 pr-3 font-medium">SEO</th>
                    <th className="py-2 pr-3 font-medium">GEO</th>
                    <th className="py-2 pr-3 font-medium">词数</th>
                    <th className="py-2 pr-3 font-medium">H2</th>
                    <th className="py-2 pr-3 font-medium">结构</th>
                    <th className="py-2 pr-3 font-medium">最后分析</th>
                    <th className="py-2 font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => {
                    const meta = statusMeta(r.status)
                    const busy = busyIds.includes(r.id)
                    return (
                      <tr key={r.id} className="align-top">
                        <td className="py-2.5 pr-3">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-800">{r.domain ?? r.url}</span>
                            {r.label && (
                              <span className="rounded bg-slate-100 px-1.5 py-px text-[10px] text-slate-600">{r.label}</span>
                            )}
                          </div>
                          <a
                            href={r.url}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-0.5 flex items-center gap-1 text-xs text-slate-400 hover:text-[#7E67F6]"
                            title={r.url}
                          >
                            {shortUrl(r.url)}
                            <ExternalLink className="size-3" />
                          </a>
                          {r.errorMessage && (
                            <p className="mt-1 max-w-[320px] text-xs text-red-600" title={r.errorMessage}>
                              {r.errorMessage.slice(0, 90)}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", meta.badge)}>
                            {meta.label}
                          </span>
                        </td>
                        <td className={cn("py-2.5 pr-3 font-semibold", scoreCls(r.seoScore))}>{r.seoScore ?? "—"}</td>
                        <td className={cn("py-2.5 pr-3 font-semibold", scoreCls(r.geoScore))}>{r.geoScore ?? "—"}</td>
                        <td className="py-2.5 pr-3 text-slate-600">{r.wordCount ?? "—"}</td>
                        <td className="py-2.5 pr-3 text-slate-600">{r.h2Count ?? "—"}</td>
                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap gap-1 text-[10px]">
                            {r.tables > 0 && <span className="rounded bg-sky-50 px-1.5 py-px text-sky-700">表 {r.tables}</span>}
                            {r.hasFaq && <span className="rounded bg-violet-50 px-1.5 py-px text-violet-700">FAQ</span>}
                            {r.lists.li > 0 && <span className="rounded bg-slate-100 px-1.5 py-px text-slate-600">列表 {r.lists.li}</span>}
                            {r.schemaTypes.length > 0 && (
                              <span className="rounded bg-emerald-50 px-1.5 py-px text-emerald-700" title={r.schemaTypes.join(", ")}>
                                Schema
                              </span>
                            )}
                            {r.tables === 0 && !r.hasFaq && r.lists.li === 0 && r.schemaTypes.length === 0 && (
                              <span className="text-slate-400">—</span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-slate-500">{fmt(r.lastAnalyzedAt)}</td>
                        <td className="py-2.5">
                          <div className="flex items-center gap-1">
                            <Button size="sm" variant="outline" onClick={() => handleAnalyze(r.id)} disabled={busy}>
                              {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <RefreshCw className="mr-1 size-3.5" />}
                              {busy ? "分析中" : "分析"}
                            </Button>
                            <button
                              onClick={() => handleDelete(r)}
                              className="rounded-md p-2 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600"
                              title="删除"
                            >
                              <Trash2 className="size-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="ring-slate-900/5">
        <CardHeader>
          <CardTitle>内容缺口分析</CardTitle>
          <CardDescription>
            填你自己的页面 URL,与上方已分析的竞品做对比:指标差距 + 竞品覆盖而你没写的小节 + 可补充的结构建议。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              className="max-w-md"
              placeholder="https://mysite.com/blog/your-page *"
              value={gapUrl}
              onChange={(e) => setGapUrl(e.target.value)}
              disabled={gapLoading}
            />
            <Button onClick={handleGap} disabled={gapLoading || analyzed.length === 0}>
              {gapLoading ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Sparkles className="mr-1 size-4" />}
              {gapLoading ? "分析中…" : "生成缺口分析"}
            </Button>
            {analyzed.length === 0 && <p className="text-xs text-slate-500">需先完成至少一个竞品分析</p>}
            {gapError && <p className="text-sm text-red-600">{gapError}</p>}
          </div>

          {gapResult && (
            <div className="space-y-4 pt-1">
              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                <span>
                  对比 {gapResult.rivalCount} 个竞品
                  {gapResult.own?.word_count != null && ` · 我方 ${gapResult.own.word_count} 字`}
                  {gapResult.own?.h2_count != null && ` · ${gapResult.own.h2_count} 个 H2`}
                </span>
                {gapResult.model && (
                  <span className="rounded bg-slate-100 px-1.5 py-px text-slate-600">
                    {gapResult.provider}/{gapResult.model} · {(gapResult.latencyMs / 1000).toFixed(1)}s
                  </span>
                )}
              </div>

              {gapResult.modelError && (
                <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700 ring-1 ring-amber-100">
                  <AlertTriangle className="mt-px size-3.5 shrink-0" />
                  模型建议生成失败({gapResult.modelError}),以下为规则对比结果。
                </p>
              )}

              <div>
                <p className="mb-2 text-[13px] font-semibold text-slate-700">指标对比</p>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-[13px]">
                    <thead className="border-b text-xs uppercase tracking-wide text-slate-400">
                      <tr>
                        <th className="py-2 pr-3 font-medium">指标</th>
                        <th className="py-2 pr-3 font-medium">我方</th>
                        <th className="py-2 pr-3 font-medium">竞品最优</th>
                        <th className="py-2 pr-3 font-medium">竞品均值</th>
                        <th className="py-2 font-medium">结论</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {gapResult.comparison.map((c) => {
                        const v = VERDICT_META[c.verdict] ?? { label: c.verdict, cls: "text-slate-500" }
                        return (
                          <tr key={c.metric}>
                            <td className="py-2 pr-3 text-slate-600">{c.label}</td>
                            <td className="py-2 pr-3 font-semibold text-slate-800">{c.own}{c.unit}</td>
                            <td className="py-2 pr-3 text-slate-600">{c.rivalBest}{c.unit}</td>
                            <td className="py-2 pr-3 text-slate-600">{c.rivalAvg}{c.unit}</td>
                            <td className={cn("py-2 font-semibold", v.cls)}>{v.label}</td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {gapResult.uncoveredHeadings.length > 0 && (
                <div>
                  <p className="mb-2 text-[13px] font-semibold text-slate-700">竞品有、你没写的小节</p>
                  <ul className="space-y-1">
                    {gapResult.uncoveredHeadings.map((h, i) => (
                      <li key={`${h.heading}-${i}`} className="flex items-start gap-2 text-[13px] text-slate-600">
                        <XCircle className="mt-px size-3.5 shrink-0 text-red-400" />
                        <span>{h.heading}</span>
                        {h.domain && <span className="text-xs text-slate-400">({h.domain})</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {gapResult.gaps.length > 0 && (
                <div>
                  <p className="mb-2 text-[13px] font-semibold text-slate-700">内容缺口</p>
                  <ul className="space-y-2">
                    {gapResult.gaps.map((g, i) => (
                      <li key={i} className="rounded-lg border border-slate-200 bg-white p-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[13px] font-medium text-slate-800">{g.topic}</span>
                          {g.priority && (
                            <span className={cn("rounded px-1.5 py-px text-[10px]", PRIORITY_META[g.priority] ?? "bg-slate-100 text-slate-600")}>
                              {g.priority}
                            </span>
                          )}
                          {g.covered_by?.length ? (
                            <span className="text-[11px] text-slate-400">竞品覆盖: {g.covered_by.join(", ")}</span>
                          ) : null}
                        </div>
                        {g.why && <p className="mt-1 text-xs text-slate-500">{g.why}</p>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {gapResult.outlineAdditions.length > 0 && (
                <div>
                  <p className="mb-2 text-[13px] font-semibold text-slate-700">建议新增的小节标题</p>
                  <ul className="space-y-1">
                    {gapResult.outlineAdditions.map((h, i) => (
                      <li key={i} className="flex items-start gap-2 text-[13px] text-slate-600">
                        <CheckCircle2 className="mt-px size-3.5 shrink-0 text-[#7E67F6]" />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {gapResult.recommendations.length > 0 && (
                <div>
                  <p className="mb-2 text-[13px] font-semibold text-slate-700">整体建议</p>
                  <ul className="space-y-1">
                    {gapResult.recommendations.map((t, i) => (
                      <li key={i} className="text-[13px] text-slate-600">· {t}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
