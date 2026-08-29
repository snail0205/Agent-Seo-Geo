import { useEffect, useState } from "react"
  import { Button } from "@/components/ui/button"
  import { Input } from "@/components/ui/input"
  import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
  import { ExternalLink, Loader2, Plus, RefreshCw, Search, Trash2 } from "lucide-react"
  import { api } from "@/lib/api"

  interface BacklinkRow {
    id: number
    sourceUrl: string
    targetUrl: string
    referringDomain: string | null
    anchorText: string | null
    status: string
    firstSeenAt: string | null
    lastSeenAt: string | null
    notes: string | null
    createdAt: string | null
  }

  interface BacklinkStats {
    total: number
    live: number
    nofollow: number
    pending: number
    lost: number
    referringDomains: number
    uniqueAnchors: number
    topDomains: Array<{ domain: string; count: number }>
    topAnchors: Array<{ anchor: string; count: number }>
  }

  const STATUSES = [
    { value: "live", label: "有效" },
    { value: "nofollow", label: "Nofollow" },
    { value: "pending", label: "待确认" },
    { value: "lost", label: "丢失" },
  ]

  const STATUS_META: Record<string, { label: string; badge: string }> = {
    live: { label: "有效", badge: "bg-green-100 text-green-700" },
    nofollow: { label: "Nofollow", badge: "bg-slate-100 text-slate-600" },
    pending: { label: "待确认", badge: "bg-amber-100 text-amber-700" },
    lost: { label: "丢失", badge: "bg-red-100 text-red-700" },
  }

  function extractDomain(url: string): string {
    try {
      return new URL(url).hostname
    } catch {
      return url.split("/")[0] || url
    }
  }

  function fmt(d?: string | null) {
    if (!d) return "—"
    return new Date(d).toLocaleString("zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
  }

  function truncate(s: string, n = 50) {
    return s.length > n ? s.slice(0, n) + "…" : s
  }

  export default function Backlinks() {
    const [rows, setRows] = useState<BacklinkRow[]>([])
    const [stats, setStats] = useState<BacklinkStats | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const [statusFilter, setStatusFilter] = useState("")
    const [domainFilter, setDomainFilter] = useState("")
    const [q, setQ] = useState("")

    const [form, setForm] = useState({
      source_url: "",
      target_url: "",
      referring_domain: "",
      anchor_text: "",
      status: "live",
      notes: "",
    })
    const [submitting, setSubmitting] = useState(false)
    const [formError, setFormError] = useState<string | null>(null)

    async function load() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        if (statusFilter) params.set("status", statusFilter)
        if (domainFilter.trim()) params.set("domain", domainFilter.trim())
        if (q.trim()) params.set("q", q.trim())
        const qs = params.toString()
        const [list, st] = await Promise.all([
          api<BacklinkRow[]>(`/api/backlinks${qs ? `?${qs}` : ""}`),
          api<BacklinkStats>("/api/backlinks/stats"),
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
    }, [])

    async function handleSubmit() {
      if (submitting) return
      const source = form.source_url.trim()
      const target = form.target_url.trim()
      if (!source || !target) {
        setFormError("请填写来源 URL 与目标 URL")
        return
      }
      setSubmitting(true)
      setFormError(null)
      try {
        await api("/api/backlinks", {
          method: "POST",
          body: JSON.stringify({
            source_url: source,
            target_url: target,
            referring_domain: form.referring_domain.trim() || undefined,
            anchor_text: form.anchor_text.trim() || undefined,
            status: form.status,
            notes: form.notes.trim() || undefined,
          }),
        })
        setForm({ source_url: "", target_url: "", referring_domain: "", anchor_text: "", status: "live", notes: "" })
        await load()
      } catch (e) {
        setFormError(e instanceof Error ? e.message : String(e))
      } finally {
        setSubmitting(false)
      }
    }

    async function handleStatusChange(id: number, status: string) {
      try {
        await api(`/api/backlinks/${id}`, { method: "PATCH", body: JSON.stringify({ status }) })
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }

    async function handleDelete(id: number) {
      if (!window.confirm("确认删除这条外链记录?")) return
      try {
        await api(`/api/backlinks/${id}`, { method: "DELETE" })
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">外链监控</h1>
          <p className="text-muted-foreground mt-1">
            录入并跟踪外部站点指向你网站的链接,掌握外链数量、来源域名与状态变化
          </p>
        </div>

        {error && <p className="text-red-600 text-sm">{error}</p>}

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard label="总外链" value={stats?.total ?? 0} sub="全部记录" />
          <StatCard label="有效" value={stats?.live ?? 0} sub="live" accent="text-green-600" />
          <StatCard label="丢失" value={stats?.lost ?? 0} sub="lost" accent="text-red-600" />
          <StatCard label="来源域名" value={stats?.referringDomains ?? 0} sub={`${stats?.uniqueAnchors ?? 0} 个锚文本`} />
        </div>

        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>录入外链</CardTitle>
              <CardDescription>记录一条外部站点指向你的反向链接,来源域名可自动从来源 URL 提取</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  placeholder="来源 URL * 如 https://other-site.com/post/xxx"
                  value={form.source_url}
                  onChange={(e) => setForm({ ...form, source_url: e.target.value })}
                  disabled={submitting}
                />
                <Input
                  placeholder="目标 URL * 你网站的页面"
                  value={form.target_url}
                  onChange={(e) => setForm({ ...form, target_url: e.target.value })}
                  disabled={submitting}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  placeholder="来源域名(留空自动提取)"
                  value={form.referring_domain}
                  onChange={(e) => setForm({ ...form, referring_domain: e.target.value })}
                  disabled={submitting}
                />
                <Input
                  placeholder="锚文本(可选)"
                  value={form.anchor_text}
                  onChange={(e) => setForm({ ...form, anchor_text: e.target.value })}
                  disabled={submitting}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <select
                  value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}
                  className="rounded-md border bg-background px-3 py-2 text-sm"
                  disabled={submitting}
                >
                  {STATUSES.map((s) => (
                    <option key={s.value} value={s.value}>{s.label}</option>
                  ))}
                </select>
                <Input
                  placeholder="备注(可选)"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  disabled={submitting}
                />
              </div>
              <div className="flex items-center gap-3">
                <Button onClick={handleSubmit} disabled={submitting}>
                  {submitting ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Plus className="mr-1 size-4" />}
                  {submitting ? "录入中…" : "录入外链"}
                </Button>
                {formError && <p className="text-red-600 text-sm">{formError}</p>}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>来源域名分布</CardTitle>
              <CardDescription>Top 10 反链来源域名</CardDescription>
            </CardHeader>
            <CardContent>
              {stats && stats.topDomains.length > 0 ? (
                <ul className="space-y-2">
                  {stats.topDomains.map((d) => (
                    <li key={d.domain}>
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span className="truncate text-slate-600">{d.domain}</span>
                        <span className="shrink-0 font-semibold">{d.count}</span>
                      </div>
                      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-[#7E67F6]"
                          style={{ width: `${Math.round((d.count / stats.topDomains[0].count) * 100)}%` }}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">暂无数据</p>
              )}
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardContent className="space-y-3 pt-4">
            <div className="flex flex-wrap items-center gap-3">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-md border bg-background px-3 py-2 text-sm"
              >
                <option value="">全部状态</option>
                {STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
              <Input
                placeholder="按来源域名筛选"
                value={domainFilter}
                onChange={(e) => setDomainFilter(e.target.value)}
                className="max-w-xs"
              />
              <Input
                placeholder="搜索 URL / 锚文本 / 备注"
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

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>外链列表</CardTitle>
              <Button variant="outline" size="sm" onClick={load} disabled={loading}>
                <RefreshCw className="mr-1 size-3.5" /> 刷新
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">还没有外链记录,先录入一条吧</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b text-xs text-muted-foreground uppercase">
                      <th className="py-2 pr-3 font-medium">来源页面</th>
                      <th className="py-2 pr-3 font-medium">目标页面</th>
                      <th className="py-2 pr-3 font-medium">锚文本</th>
                      <th className="py-2 pr-3 font-medium">状态</th>
                      <th className="py-2 pr-3 font-medium">最近发现</th>
                      <th className="py-2 font-medium text-right">操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const st = STATUS_META[r.status] ?? { label: r.status, badge: "bg-slate-100 text-slate-600" }
                      return (
                        <tr key={r.id} className="border-b last:border-0">
                          <td className="py-2.5 pr-3">
                            <a
                              href={r.sourceUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-1 text-[#7E67F6] hover:underline"
                            >
                              {truncate(r.sourceUrl)} <ExternalLink className="size-3 shrink-0" />
                            </a>
                            <p className="mt-0.5 text-xs text-slate-400">
                              {r.referringDomain ?? extractDomain(r.sourceUrl)}
                            </p>
                          </td>
                          <td className="max-w-56 truncate py-2.5 pr-3 text-slate-600" title={r.targetUrl}>
                            {truncate(r.targetUrl)}
                          </td>
                          <td className="max-w-48 truncate py-2.5 pr-3 text-slate-600" title={r.anchorText ?? ""}>
                            {r.anchorText ?? "—"}
                          </td>
                          <td className="py-2.5 pr-3">
                            <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${st.badge}`}>{st.label}</span>
                          </td>
                          <td className="py-2.5 pr-3 text-xs text-slate-500">{fmt(r.lastSeenAt)}</td>
                          <td className="py-2.5 text-right">
                            <select
                              value={r.status}
                              onChange={(e) => handleStatusChange(r.id, e.target.value)}
                              className="mr-2 rounded-md border bg-background px-1.5 py-1 text-xs"
                            >
                              {STATUSES.map((s) => (
                                <option key={s.value} value={s.value}>{s.label}</option>
                              ))}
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

  function StatCard({ label, value, sub, accent }: { label: string; value: number; sub: string; accent?: string }) {
    return (
      <Card>
        <CardContent className="pt-5">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className={`mt-1 text-3xl font-bold ${accent ?? "text-slate-900"}`}>{value}</p>
          <p className="mt-1 text-xs text-slate-400">{sub}</p>
        </CardContent>
      </Card>
    )
  }
