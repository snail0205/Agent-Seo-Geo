import { useEffect, useMemo, useState } from "react"
import {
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
import { ExternalLink, Loader2, Plus, RefreshCw, Search, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api"
import { useProject } from "@/lib/project"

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

interface SourceStat {
  source: string
  total: number
  visible: number
  rate: number
}

interface CitationStats {
  total: number
  visible: number
  missing: number
  visibilityRate: number
  bySource: SourceStat[]
  topUrls: Array<{ url: string; count: number }>
}

const SOURCES = [
  { value: "perplexity", label: "Perplexity" },
  { value: "chatgpt", label: "ChatGPT Search" },
  { value: "gemini", label: "Gemini" },
  { value: "other", label: "其他" },
]

const SOURCE_META: Record<string, { label: string; badge: string }> = {
  perplexity: { label: "Perplexity", badge: "bg-sky-50 text-sky-700" },
  chatgpt: { label: "ChatGPT Search", badge: "bg-emerald-50 text-emerald-700" },
  gemini: { label: "Gemini", badge: "bg-violet-50 text-violet-700" },
  other: { label: "其他", badge: "bg-slate-100 text-slate-600" },
}

const STATUS_META: Record<string, { label: string; badge: string }> = {
  visible: { label: "可见", badge: "bg-emerald-100 text-emerald-700" },
  missing: { label: "缺失", badge: "bg-red-100 text-red-700" },
}

function sourceMeta(source: string) {
  return SOURCE_META[source] ?? { label: source, badge: "bg-slate-100 text-slate-600" }
}

function statusMeta(status: string) {
  return STATUS_META[status] ?? { label: status, badge: "bg-slate-100 text-slate-600" }
}

function rateColor(rate: number): string {
  return rate >= 80 ? "text-emerald-600" : rate >= 50 ? "text-amber-600" : "text-red-600"
}

function barColor(rate: number): string {
  return rate >= 80 ? "#10B981" : rate >= 50 ? "#F59E0B" : "#EF4444"
}

function fmt(d?: string | null) {
  if (!d) return "—"
  return new Date(d).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
}

function truncate(s: string, n = 52) {
  return s.length > n ? s.slice(0, n) + "…" : s
}

function splitBatchLine(line: string): string[] {
    if (line.includes("\t")) return line.split("\t").map((p) => p.trim())
    const out: string[] = []
    let cur = ""
    let inQuotes = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (inQuotes) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"'
            i++
          } else {
            inQuotes = false
          }
        } else {
          cur += ch
        }
      } else if (ch === '"') {
        inQuotes = true
      } else if (ch === ",") {
        out.push(cur.trim())
        cur = ""
      } else {
        cur += ch
      }
    }
    out.push(cur.trim())
    return out
  }

function SourceTooltip({
  active,
  payload,
}: {
  active?: boolean
  payload?: Array<{ payload?: { name: string; rate: number; visible: number; total: number } }>
}) {
  if (!active || !payload?.length) return null
  const item = payload[0]?.payload
  if (!item) return null
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
      <p className="mb-1 font-semibold text-slate-900">{item.name}</p>
      <p className="text-slate-500">
        可见率 <span className="font-medium text-slate-900">{item.rate}%</span> ({item.visible}/{item.total})
      </p>
    </div>
  )
}

export default function Citations() {
  const [rows, setRows] = useState<CitationRow[]>([])
  const [stats, setStats] = useState<CitationStats | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [sourceFilter, setSourceFilter] = useState("")
  const [statusFilter, setStatusFilter] = useState("")
  const [q, setQ] = useState("")

  const [form, setForm] = useState({ source: "perplexity", query: "", cited_url: "", snippet: "" })
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)

  const [batchOpen, setBatchOpen] = useState(false)
  const [batchText, setBatchText] = useState("")
  const [batchLoading, setBatchLoading] = useState(false)
  const [batchResult, setBatchResult] = useState<{ created: number; failed: number; errors: string[] } | null>(null)

  const { currentProjectId } = useProject()

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams()
      if (currentProjectId) params.set("project_id", String(currentProjectId))
      if (sourceFilter) params.set("source", sourceFilter)
      if (statusFilter) params.set("status", statusFilter)
      if (q.trim()) params.set("q", q.trim())
      const qs = params.toString()
      const [list, st] = await Promise.all([
        api<CitationRow[]>(`/api/citations${qs ? `?${qs}` : ""}`),
        api<CitationStats>(`/api/citations/stats${currentProjectId ? `?project_id=${currentProjectId}` : ""}`),
      ])
      setRows(list)
      setStats(st)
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

  const sourceData = useMemo(
    () =>
      (stats?.bySource ?? []).map((s) => ({
        source: s.source,
        name: sourceMeta(s.source).label,
        rate: s.rate,
        visible: s.visible,
        total: s.total,
      })),
    [stats],
  )

  const kpis = [
    { label: "追踪查询", value: stats?.total ?? 0, sub: "条 AI 引用记录", cls: "text-slate-900" },
    { label: "可见", value: stats?.visible ?? 0, sub: "被 AI 回答引用", cls: "text-emerald-600" },
    { label: "缺失", value: stats?.missing ?? 0, sub: "未被引用,可做内容缺口", cls: "text-red-600" },
    {
      label: "可见率",
      value: `${stats?.visibilityRate ?? 0}%`,
      sub: "可见 / 总查询",
      cls: rateColor(stats?.visibilityRate ?? 0),
    },
  ]

  async function handleSubmit() {
    if (submitting) return
    const query = form.query.trim()
    if (!query) {
      setFormError("请填写要追踪的查询语句")
      return
    }
    setSubmitting(true)
    setFormError(null)
    try {
      await api("/api/citations", {
        method: "POST",
        body: JSON.stringify({
          source: form.source,
          query,
          cited_url: form.cited_url.trim() || undefined,
          snippet: form.snippet.trim() || undefined,
          project_id: currentProjectId ?? undefined,
        }),
      })
      setForm({ source: form.source, query: "", cited_url: "", snippet: "" })
      await load()
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleStatusChange(id: number, status: string) {
    try {
      await api(`/api/citations/${id}`, { method: "PATCH", body: JSON.stringify({ status }) })
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function handleDelete(id: number) {
    if (!window.confirm("确认删除这条引用记录?")) return
    try {
      await api(`/api/citations/${id}`, { method: "DELETE" })
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function handleBatchSubmit() {
    if (batchLoading) return
    const lines = batchText.split("\n").map((l) => l.trim()).filter(Boolean)
    const parseErrors: string[] = []
    if (lines.length === 0) {
      setBatchResult({ created: 0, failed: 0, errors: ["没有可导入的行"] })
      return
    }
    const validSources = new Set(SOURCES.map((s) => s.value))
    const rows: Array<Record<string, string>> = []
    lines.forEach((line, i) => {
      const parts = splitBatchLine(line)
      const [source, query, cited_url, snippet] = parts
      if (!source || !query) {
        parseErrors.push(`第 ${i + 1} 行缺少来源或查询语句`)
        return
      }
      if (!validSources.has(source)) {
        parseErrors.push(`第 ${i + 1} 行来源无效(应为 perplexity/chatgpt/gemini/other)`)
        return
      }
      rows.push({ source, query, cited_url: cited_url || "", snippet: snippet || "" })
    })
    if (rows.length === 0) {
      setBatchResult({ created: 0, failed: 0, errors: parseErrors })
      return
    }
    setBatchLoading(true)
    setBatchResult(null)
    try {
      const res = await api<{ created: unknown[]; failed: Array<{ index: number; error: string }> }>(
        "/api/citations/batch",
        { method: "POST", body: JSON.stringify({ rows, project_id: currentProjectId ?? undefined }) },
      )
      const errors = parseErrors.concat(res.failed.map((f) => `第 ${f.index + 1} 行: ${f.error}`))
      setBatchResult({ created: res.created.length, failed: res.failed.length + parseErrors.length, errors })
      setBatchText("")
      await load()
    } catch (e) {
      setBatchResult({ created: 0, failed: rows.length, errors: [e instanceof Error ? e.message : String(e)] })
    } finally {
      setBatchLoading(false)
    }
  }

  const hasData = (stats?.total ?? 0) > 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">AI 引用监控</h1>
          <p className="mt-1 text-sm text-slate-500">
            追踪你的内容在 Perplexity / ChatGPT Search / Gemini 等生成式搜索回答中的被引用情况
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
            <CardTitle>录入引用记录</CardTitle>
            <CardDescription>
              记录一次"某查询在某个 AI 里是否引用了你的页面"。填写被引 URL 即视为「可见」,留空则为「缺失」。
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)]">
              <select
                value={form.source}
                onChange={(e) => setForm({ ...form, source: e.target.value })}
                className="rounded-md border bg-background px-3 py-2 text-sm"
                disabled={submitting}
              >
                {SOURCES.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
              <Input
                placeholder="查询语句 * 如 适合初学者的跑鞋推荐"
                value={form.query}
                onChange={(e) => setForm({ ...form, query: e.target.value })}
                disabled={submitting}
              />
              <p className="text-xs text-muted-foreground">
                  每行一条:来源(perplexity/chatgpt/gemini/other), 查询语句, 被引URL(可选), 引用片段(可选)。优先用 Tab 分隔;逗号分隔时含逗号的字段请用双引号包裹,如 "https://a.com/x?b=1,c=2"
              </p>
            </div>
            <Input
              placeholder="被引用的页面 URL(留空表示该查询未被引用)"
              value={form.cited_url}
              onChange={(e) => setForm({ ...form, cited_url: e.target.value })}
              disabled={submitting}
            />
            <Input
              placeholder="AI 回答中的引用片段(可选)"
              value={form.snippet}
              onChange={(e) => setForm({ ...form, snippet: e.target.value })}
              disabled={submitting}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={handleSubmit} disabled={submitting}>
                {submitting ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Plus className="mr-1 size-4" />}
                {submitting ? "录入中…" : "录入记录"}
              </Button>
              <Button variant="outline" onClick={() => setBatchOpen(!batchOpen)} disabled={submitting}>
                <Upload className="mr-1 size-4" /> {batchOpen ? "收起批量导入" : "批量导入"}
              </Button>
              {formError && <p className="text-sm text-red-600">{formError}</p>}
            </div>
            {batchOpen && (
              <div className="space-y-2 rounded-md border p-3">
                <p className="text-sm font-medium">批量导入</p>
                <p className="text-xs text-muted-foreground">
                  每行一条,用 Tab 或逗号分隔: 来源(perplexity/chatgpt/gemini/other), 查询语句, 被引URL(可选), 引用片段(可选)
                </p>
                <textarea
                  value={batchText}
                  onChange={(e) => setBatchText(e.target.value)}
                  rows={5}
                  placeholder={"perplexity,\t适合初学者的跑鞋推荐,\thttps://example.com/best-running-shoes\nchatgpt,\t如何选择缓震跑鞋"}
                  className="w-full rounded-md border bg-background p-2 font-mono text-xs"
                />
                <div className="flex items-center gap-3">
                  <Button size="sm" onClick={handleBatchSubmit} disabled={batchLoading}>
                    {batchLoading ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Upload className="mr-1 size-3.5" />}
                    {batchLoading ? "导入中…" : "开始导入"}
                  </Button>
                  {batchResult && (
                    <p className="text-xs text-slate-600">
                      成功 {batchResult.created} 条,失败 {batchResult.failed} 条
                    </p>
                  )}
                </div>
                {batchResult && batchResult.errors.length > 0 && (
                  <ul className="space-y-0.5 text-xs text-red-600">
                    {batchResult.errors.slice(0, 5).map((e, i) => (
                      <li key={i}>{e}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="ring-slate-900/5">
          <CardHeader>
            <CardTitle>被引用页面 Top</CardTitle>
            <CardDescription>被 AI 引用次数最多的页面</CardDescription>
          </CardHeader>
          <CardContent>
            {stats && stats.topUrls.length > 0 ? (
              <ul className="space-y-2.5">
                {stats.topUrls.map((u) => (
                  <li key={u.url}>
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="truncate text-slate-600" title={u.url}>{truncate(u.url, 34)}</span>
                      <span className="shrink-0 font-semibold">{u.count}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-[#7E67F6]"
                        style={{ width: `${Math.round((u.count / stats.topUrls[0].count) * 100)}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">暂无被引用页面</p>
            )}
          </CardContent>
        </Card>
      </div>

      {hasData && (
        <Card className="ring-slate-900/5">
          <CardHeader>
            <CardTitle>各来源可见率</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="h-52">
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
                  <Tooltip cursor={{ fill: "#F8FAFC" }} content={<SourceTooltip />} />
                  <Bar dataKey="rate" radius={[0, 4, 4, 0]} barSize={16}>
                    {sourceData.map((s) => (
                      <Cell key={s.source} fill={barColor(s.rate)} />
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
      )}

      <Card className="ring-slate-900/5">
        <CardContent className="space-y-3 pt-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="rounded-md border bg-background px-3 py-2 text-sm"
            >
              <option value="">全部来源</option>
              {SOURCES.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-md border bg-background px-3 py-2 text-sm"
            >
              <option value="">全部状态</option>
              <option value="visible">可见</option>
              <option value="missing">缺失</option>
            </select>
            <Input
              placeholder="搜索查询 / URL / 片段"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="max-w-xs"
            />
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              {loading ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Search className="mr-1 size-3.5" />}
              查询
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="ring-slate-900/5">
        <CardHeader>
          <CardTitle>引用记录</CardTitle>
        </CardHeader>
        <CardContent>
          {rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              还没有引用记录。向 AI 搜索提问后,把你的查询与被引情况录入上方即可开始追踪。
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b text-[11px] uppercase tracking-wide text-slate-400">
                    <th className="py-2 pr-3 font-medium">来源</th>
                    <th className="py-2 pr-3 font-medium">查询语句</th>
                    <th className="py-2 pr-3 font-medium">被引用页面</th>
                    <th className="py-2 pr-3 font-medium">状态</th>
                    <th className="py-2 pr-3 font-medium">记录时间</th>
                    <th className="py-2 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {rows.map((r) => {
                    const src = sourceMeta(r.source)
                    const st = statusMeta(r.status)
                    return (
                      <tr key={r.id} className="transition-colors hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3">
                          <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", src.badge)}>
                            {src.label}
                          </span>
                        </td>
                        <td className="max-w-[280px] py-2.5 pr-3">
                          <p className="truncate font-medium text-slate-900" title={r.query}>{r.query}</p>
                          {r.snippet && (
                            <p className="mt-0.5 truncate text-xs text-slate-400" title={r.snippet}>{r.snippet}</p>
                          )}
                        </td>
                        <td className="max-w-[220px] py-2.5 pr-3">
                          {r.citedUrl ? (
                            <a
                              href={r.citedUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-1 text-[#7E67F6] hover:underline"
                              title={r.citedUrl}
                            >
                              <span className="truncate">{truncate(r.citedUrl, 34)}</span>
                              <ExternalLink className="size-3 shrink-0" />
                            </a>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium", st.badge)}>
                            {st.label}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-xs text-slate-500">{fmt(r.foundAt ?? r.createdAt)}</td>
                        <td className="py-2.5 text-right">
                          <select
                            value={r.status}
                            onChange={(e) => handleStatusChange(r.id, e.target.value)}
                            className="mr-2 rounded-md border bg-background px-1.5 py-1 text-xs"
                          >
                            <option value="visible">可见</option>
                            <option value="missing">缺失</option>
                          </select>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={() => handleDelete(r.id)}
                            title="删除"
                            className="text-red-500 hover:text-red-600"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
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
    </div>
  )
}
