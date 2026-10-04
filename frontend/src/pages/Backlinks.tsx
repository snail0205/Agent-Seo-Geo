import { useEffect, useState } from "react"
  import { Button } from "@/components/ui/button"
  import { Input } from "@/components/ui/input"
  import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
  import { ExternalLink, Loader2, Plus, RefreshCw, Scan, Search, Trash2, Upload } from "lucide-react"
  import { api } from "@/lib/api"
  import { useProject } from "@/lib/project"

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
    lastCheckedAt: string | null
    checkResult: string | null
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

  const CHECK_META: Record<string, { label: string; badge: string }> = {
    found: { label: "存活", badge: "bg-green-50 text-green-600" },
    not_found: { label: "丢失", badge: "bg-red-50 text-red-600" },
    fetch_failed: { label: "抓取失败", badge: "bg-amber-50 text-amber-600" },
    // crawl_denied = 对方站点的 robots.txt 不允许抓这个路径(抓取合规)。
    // 这条也不是"抓不到":地址本身没问题,是站点规则不让抓,所以要能一眼分辨。
    crawl_denied: { label: "站点规则拒绝", badge: "bg-orange-50 text-orange-600" },
    // unsafe_url = 来源地址指向内网/本机,被出站地址白名单拒了(SSRF 防护)。
    // 它和「抓取失败」不是一回事:不是抓不到,而是这条地址本身不该被访问 ——
    // 标红而不是标黄,免得用户当成网络抖动去反复重试。
    unsafe_url: { label: "地址不安全", badge: "bg-red-100 text-red-700" },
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

    const [batchOpen, setBatchOpen] = useState(false)
    const [batchText, setBatchText] = useState("")
    const [batchLoading, setBatchLoading] = useState(false)
    const [batchResult, setBatchResult] = useState<{ created: number; failed: number; errors: string[] } | null>(null)

    const [checking, setChecking] = useState(false)
    // 后台执行:把批量检测交给 worker,页面不阻塞
    const [asyncCheck, setAsyncCheck] = useState(false)
    const [checkMsg, setCheckMsg] = useState<string | null>(null)

    const { currentProjectId } = useProject()

    async function load() {
      setLoading(true)
      setError(null)
      try {
        const params = new URLSearchParams()
        if (currentProjectId) params.set("project_id", String(currentProjectId))
        if (statusFilter) params.set("status", statusFilter)
        if (domainFilter.trim()) params.set("domain", domainFilter.trim())
        if (q.trim()) params.set("q", q.trim())
        const qs = params.toString()
        const [list, st] = await Promise.all([
          api<BacklinkRow[]>(`/api/backlinks${qs ? `?${qs}` : ""}`),
          api<BacklinkStats>(`/api/backlinks/stats${currentProjectId ? `?project_id=${currentProjectId}` : ""}`),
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
            project_id: currentProjectId ?? undefined,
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

    async function handleBatchSubmit() {
      if (batchLoading) return
      const lines = batchText.split("\n").map((l) => l.trim()).filter(Boolean)
      const parseErrors: string[] = []
      if (lines.length === 0) {
        setBatchResult({ created: 0, failed: 0, errors: ["没有可导入的行"] })
        return
      }
      const rows: Array<Record<string, string>> = []
      lines.forEach((line, i) => {
        const sep = line.includes("\t") ? "\t" : ","
        const parts = line.split(sep).map((p) => p.trim())
        const [source_url, target_url, anchor_text, status] = parts
        if (!source_url || !target_url) {
          parseErrors.push(`第 ${i + 1} 行缺少来源或目标 URL`)
          return
        }
        rows.push({ source_url, target_url, anchor_text: anchor_text || "", status: status || "live" })
      })
      if (rows.length === 0) {
        setBatchResult({ created: 0, failed: 0, errors: parseErrors })
        return
      }
      setBatchLoading(true)
      setBatchResult(null)
      try {
        const res = await api<{ created: unknown[]; failed: Array<{ index: number; error: string }> }>(
          "/api/backlinks/batch",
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

    async function handleCheck(ids: number[]) {
      if (checking) return
      setChecking(true)
      setCheckMsg(null)
      try {
        // 后台执行:批量检测是网络型长任务(每条最多 8s),交给 worker 跑,
        // 页面立即拿到 taskId,进度去任务中心看
        if (asyncCheck) {
          const enq = await api<{ taskId: number; queuePosition: number }>("/api/tasks", {
            method: "POST",
            body: JSON.stringify({
              task_type: "backlink_check",
              project_id: currentProjectId ?? undefined,
              payload: { ids, project_id: currentProjectId ?? undefined },
            }),
          })
          setCheckMsg(`已提交后台检测(任务 #${enq.taskId}),进度见「任务中心」`)
          return
        }
        const res = await api<Array<{ id: number; status: string; checkResult: string; error?: string }>>(
          "/api/backlinks/check",
          { method: "POST", body: JSON.stringify({ ids, project_id: currentProjectId ?? undefined }) },
        )
        const found = res.filter((r) => r.checkResult === "found").length
        const notFound = res.filter((r) => r.checkResult === "not_found").length
        const failed = res.filter((r) => r.checkResult === "fetch_failed").length
        // unsafe_url 单独计数:混在「抓取失败」里就分不清"网络不通"和"这条地址不该被访问"
        const unsafe = res.filter((r) => r.checkResult === "unsafe_url").length
        const denied = res.filter((r) => r.checkResult === "crawl_denied").length
        setCheckMsg(
          `检测完成: 存活 ${found} / 丢失 ${notFound} / 抓取失败 ${failed}` +
            ` / 地址不安全 ${unsafe} / 站点规则拒绝 ${denied}`,
        )
        await load()
      } catch (e) {
        setCheckMsg("检测失败: " + (e instanceof Error ? e.message : String(e)))
      } finally {
        setChecking(false)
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
                <Button variant="outline" onClick={() => setBatchOpen(!batchOpen)} disabled={submitting}>
                  <Upload className="mr-1 size-4" /> {batchOpen ? "收起批量导入" : "批量导入"}
                </Button>
                {formError && <p className="text-red-600 text-sm">{formError}</p>}
              </div>
              {batchOpen && (
                <div className="space-y-2 rounded-md border p-3">
                  <p className="text-sm font-medium">批量导入</p>
                  <p className="text-xs text-muted-foreground">
                    每行一条,用 Tab 或逗号分隔: 来源URL, 目标URL, 锚文本(可选), 状态(可选, live/nofollow/pending/lost)
                  </p>
                  <textarea
                    value={batchText}
                    onChange={(e) => setBatchText(e.target.value)}
                    rows={5}
                    placeholder={
                      "https://site-a.com/post/1,\thttps://example.com/page,\t锚文本,\tlive\nhttps://site-b.com/p/2,\thttps://example.com/page2"
                    }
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
              <div className="flex items-center gap-2">
                {checkMsg && <p className="text-xs text-slate-500">{checkMsg}</p>}
                <Button variant="outline" size="sm" onClick={() => handleCheck([])} disabled={checking || rows.length === 0}>
                  {checking ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Scan className="mr-1 size-3.5" />}
                  {checking ? "检测中…" : asyncCheck ? "提交后台检测" : "检测全部"}
                </Button>
                <label className="flex items-center gap-1.5 text-xs text-slate-500">
                  <input
                    type="checkbox"
                    className="size-3.5"
                    checked={asyncCheck}
                    onChange={(e) => setAsyncCheck(e.target.checked)}
                  />
                  后台执行
                </label>
                <Button variant="outline" size="sm" onClick={load} disabled={loading}>
                  <RefreshCw className="mr-1 size-3.5" /> 刷新
                </Button>
              </div>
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
                      <th className="py-2 pr-3 font-medium">检测结果</th>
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
                          <td className="py-2.5 pr-3">
                            {r.checkResult ? (
                              <div>
                                <span
                                  className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                                    CHECK_META[r.checkResult]?.badge ?? "bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  {CHECK_META[r.checkResult]?.label ?? r.checkResult}
                                </span>
                                {r.lastCheckedAt && (
                                  <p className="mt-0.5 text-xs text-slate-400">{fmt(r.lastCheckedAt)}</p>
                                )}
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">未检测</span>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 text-xs text-slate-500">{fmt(r.lastSeenAt)}</td>
                          <td className="py-2.5 text-right">
                            <Button
                              size="icon-sm"
                              variant="ghost"
                              onClick={() => handleCheck([r.id])}
                              disabled={checking}
                              title="检测是否存活"
                            >
                              <Scan className="size-3.5" />
                            </Button>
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
