import { useState } from "react"
import { Bar, BarChart, Cell, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ResponsiveContainer, Tooltip, XAxis, YAxis,} from "recharts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { api } from "@/lib/api"

interface AuditIssue {
    type: string
    severity: "high" | "medium" | "low"
    message: string
    suggestion: string
}

interface AuditResult {
    taskId: number
    reportId: number
    url: string | null
    score: number
    categoryScores: Record<string, number>
    issues: AuditIssue[]
    suggestions: string[]
    latencyMs: number
}

const CATEGORY_LABELS: Record<string, string> = {
    h1: "H1",
    hierarchy: "标题层级",
    title: "Meta 标题",
    description: "Meta 描述",
    images: "图片 Alt",
    schema: "Schema",
    keyword: "关键词",
    length: "正文长度",
}

const SEVERITY_META: Record<string, { label: string; badge: string }> = {
    high: { label: "严重", badge: "bg-red-100 text-red-700" },
    medium: { label: "中等", badge: "bg-amber-100 text-amber-700" },
    low: { label: "轻微", badge: "bg-slate-100 text-slate-600" },
}

function scoreColor(score: number) {
    if (score >= 80) return "text-green-600"
    if (score >= 60) return "text-amber-600"
    return "text-red-600"
}

 export default function SiteAudit() {
    const [url, setUrl] = useState("")
    const [keyword, setKeyword] = useState("")
    const [html, setHtml] = useState("")
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [result, setResult] = useState<AuditResult | null>(null)

    async function handleAudit() {
      if (loading) return
      const u = url.trim()
      const k = keyword.trim()
      if (!u && !html.trim()) {
        setError("请填写 URL 或粘贴页面 HTML")
        return
      }
      setLoading(true)
      setError(null)
      try {
        const data = await api<AuditResult>("/api/audits", {
          method: "POST",
          body: JSON.stringify({ url: u || undefined, keyword: k || undefined, html: html.trim() }),
        })
        setResult(data)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    }

    const radarData = result
      ? Object.entries(result.categoryScores).map(([key, value]) => ({
          category: CATEGORY_LABELS[key] ?? key,
          score: value,
        }))
      : []

    const severityData = result
      ? (["high", "medium", "low"] as const).map((s) => ({
          name: SEVERITY_META[s].label,
          count: result.issues.filter((i) => i.severity === s).length,
        }))
      : []

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">站内 SEO 审计</h1>
          <p className="text-muted-foreground mt-1">
            输入 URL 或粘贴页面 HTML,自动检测 H 标签、Meta、图片 Alt、Schema 等结构问题
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>审计目标</CardTitle>
            <CardDescription>填写 URL 时自动抓取页面;也可直接粘贴 HTML(优先使用);填写关键词会检测其是否出现在正文</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-3 flex-wrap">
              <Input
                placeholder="页面 URL,如 https://example.com/blog/xxx"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                className="max-w-md"
                disabled={loading}
              />
              <Input
                placeholder="目标关键词(可选)"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                className="max-w-xs"
                disabled={loading}
              />
            </div>
            <textarea
              placeholder="或直接粘贴页面 HTML(留空则按 URL 抓取)"
              value={html}
              onChange={(e) => setHtml(e.target.value)}
              rows={5}
              className="w-full rounded-md border bg-background px-3 py-2 text-sm font-mono"
              disabled={loading}
            />
            <div className="flex items-center gap-3">
              <Button onClick={handleAudit} disabled={loading}>
                {loading ? "审计中…" : "开始审计"}
              </Button>
              {error && <p className="text-red-600 text-sm">{error}</p>}
            </div>
          </CardContent>
        </Card>

        {result && (
          <div className="grid gap-6 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>总分</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col items-center py-8">
                <div className={`text-5xl font-bold ${scoreColor(result.score)}`}>{result.score}</div>
                <p className="mt-2 text-sm text-muted-foreground">
                  {result.score >= 80 ? "优秀" : result.score >= 60 ? "待优化" : "需修复"} · {result.latencyMs}ms
                </p>
                {result.url && <p className="mt-1 max-w-full truncate text-xs text-muted-foreground">{result.url}</p>}
              </CardContent>
            </Card>

            <Card className="md:col-span-2">
              <CardHeader>
                <CardTitle>各检测项得分</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <RadarChart data={radarData} outerRadius="70%">
                      <PolarGrid />
                      <PolarAngleAxis dataKey="category" tick={{ fontSize: 12 }} />
                      <PolarRadiusAxis domain={[0, 100]} tickCount={5} tick={{ fontSize: 10 }} />
                      <Radar name="得分" dataKey="score" stroke="#4f46e5" fill="#4f46e5" fillOpacity={0.35} />
                      <Tooltip />
                    </RadarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {result && (
          <div className="grid gap-6 md:grid-cols-3">
            <Card>
              <CardHeader>
                <CardTitle>问题分布</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={severityData}>
                      <XAxis dataKey="name" tick={{ fontSize: 12 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                      <Tooltip />
                      <Bar dataKey="count" name="问题数" radius={[4, 4, 0, 0]}>
                        {severityData.map((_, i) => (
                          <Cell key={i} fill={["#ef4444", "#f59e0b", "#64748b"][i]} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card className="md:col-span-2">
              <CardHeader>
                <CardTitle>问题清单</CardTitle>
              </CardHeader>
              <CardContent>
                {result.issues.length === 0 ? (
                  <p className="text-sm text-muted-foreground">未发现结构问题</p>
                ) : (
                  <ul className="space-y-2">
                    {result.issues.map((it, i) => (
                      <li key={i} className="rounded-md border p-3">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${SEVERITY_META[it.severity].badge}`}>
                            {SEVERITY_META[it.severity].label}
                          </span>
                          <span className="text-xs text-muted-foreground">{CATEGORY_LABELS[it.type] ?? it.type}</span>
                          <span className="text-sm font-medium">{it.message}</span>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1">{it.suggestion}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {result && result.suggestions.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle>优化建议</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="list-disc pl-5 space-y-1 text-sm">
                {result.suggestions.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
    )
}