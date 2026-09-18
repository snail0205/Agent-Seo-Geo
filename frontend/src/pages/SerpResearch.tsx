import { useCallback, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Globe,
  Loader2,
  Plus,
  Search,
  Sparkles,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api"
import { useProject } from "@/lib/project"

interface SerpResult {
  position: number
  title: string
  url: string
  snippet: string
  engine: string
}

interface SerpSearchResult {
  taskId: number
  projectId: number
  query: string
  status: string
  message: string | null
  count: number
  results: SerpResult[]
  suggestions: string[]
  answers: string[]
  terms: string[]
  durationMs: number
}

interface RagIndexResult {
  taskId: number
  urls: number
  indexedUrls: number
  chunks: number
  failed: Array<{ url: string; error: string }>
}

type RowAction = "competitor" | "rag"

export default function SerpResearch() {
  const { currentProjectId } = useProject()
  const [query, setQuery] = useState("")
  const [limit, setLimit] = useState(10)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<SerpSearchResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<Record<string, RowAction | undefined>>({})
  const [note, setNote] = useState<{ kind: "ok" | "err"; text: string } | null>(null)

  const search = useCallback(async () => {
    const q = query.trim()
    if (!q) {
      setError("请输入搜索关键词")
      return
    }
    setLoading(true)
    setError(null)
    setNote(null)
    try {
      const data = await api<SerpSearchResult>("/api/serp/search", {
        method: "POST",
        body: JSON.stringify({ query: q, limit, project_id: currentProjectId ?? undefined }),
      })
      setResult(data)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [query, limit, currentProjectId])

  const markBusy = (url: string, action: RowAction | undefined) =>
    setBusy((prev) => ({ ...prev, [url]: action }))

  const addCompetitor = async (row: SerpResult) => {
    markBusy(row.url, "competitor")
    setNote(null)
    try {
      await api("/api/competitors", {
        method: "POST",
        body: JSON.stringify({ url: row.url, project_id: currentProjectId ?? undefined }),
      })
      setNote({ kind: "ok", text: `已加入竞品:${row.url}` })
    } catch (e) {
      setNote({ kind: "err", text: e instanceof Error ? e.message : String(e) })
    } finally {
      markBusy(row.url, undefined)
    }
  }

  const sendToRag = async (row: SerpResult) => {
    markBusy(row.url, "rag")
    setNote(null)
    try {
      const data = await api<RagIndexResult>("/api/articles/rag/index", {
        method: "POST",
        body: JSON.stringify({ urls: [row.url], project_id: currentProjectId ?? undefined }),
      })
      const failed = data.failed?.[0]
      setNote(
        failed
          ? { kind: "err", text: `入库失败:${failed.error}` }
          : { kind: "ok", text: `已入库 ${data.indexedUrls} 个 URL,共 ${data.chunks} 个分块` },
      )
    } catch (e) {
      setNote({ kind: "err", text: e instanceof Error ? e.message : String(e) })
    } finally {
      markBusy(row.url, undefined)
    }
  }

  const degraded = result !== null && result.status !== "ok"

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold">
          <Globe className="h-6 w-6" />
          SERP Research
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          通过自建 SearXNG 查看真实搜索排名,并把有价值的页面直接送去竞品分析或 RAG 素材库。
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">搜索</CardTitle>
          <CardDescription>输入种子词,查看该词在当前搜索结果中的真实排名。</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[240px] flex-1 space-y-1">
              <label className="text-xs font-medium text-muted-foreground">关键词</label>
              <Input
                placeholder="例如:跑步鞋推荐"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !loading) void search()
                }}
              />
            </div>
            <div className="w-24 space-y-1">
              {/* 上限 10 是数据源的真实能力:SearXNG + bing 单页固定 10 条,分页不可用 */}
              <label className="text-xs font-medium text-muted-foreground">条数</label>
              <Input
                type="number"
                min={1}
                max={10}
                value={limit}
                onChange={(e) => setLimit(Math.max(1, Math.min(10, Number(e.target.value) || 10)))}
              />
            </div>
            <Button onClick={() => void search()} disabled={loading}>
              {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Search className="mr-2 h-4 w-4" />}
              搜索
            </Button>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {note && (
            <div
              className={cn(
                "flex items-start gap-2 rounded-md border p-3 text-sm",
                note.kind === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/5 text-emerald-700"
                  : "border-destructive/40 bg-destructive/5 text-destructive",
              )}
            >
              {note.kind === "ok" ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <span className="break-all">{note.text}</span>
            </div>
          )}

          {degraded && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-700">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-medium">SERP 数据源当前不可用</div>
                <div className="mt-0.5 text-amber-700/90">
                  {result?.message ?? "SearXNG 未启动或不可达。"}
                </div>
                <div className="mt-0.5 text-xs text-amber-700/70">
                  启动方式:docker compose up -d searxng(宿主端口 8888)
                </div>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {result && result.status === "ok" && (
        <>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                排名结果
                <span className="ml-2 text-sm font-normal text-muted-foreground">
                  {result.count} 条 · {result.durationMs}ms
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {result.results.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">没有返回任何结果。</p>
              ) : (
                <div className="space-y-3">
                  {result.results.map((row) => (
                    <div
                      key={row.url}
                      className="flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-start sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start gap-2">
                          <span className="mt-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded bg-muted px-1.5 text-xs font-medium">
                            {row.position}
                          </span>
                          <a
                            href={row.url}
                            target="_blank"
                            rel="noreferrer"
                            className="break-words font-medium text-primary hover:underline"
                          >
                            {row.title || row.url}
                            <ExternalLink className="ml-1 inline h-3 w-3 align-baseline" />
                          </a>
                        </div>
                        <div className="mt-1 truncate text-xs text-muted-foreground">{row.url}</div>
                        {row.snippet && (
                          <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{row.snippet}</p>
                        )}
                        {row.engine && (
                          <span className="mt-1 inline-block rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                            {row.engine}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy[row.url] !== undefined}
                          onClick={() => void addCompetitor(row)}
                          title="加入竞品分析"
                        >
                          {busy[row.url] === "competitor" ? (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Plus className="mr-1 h-3.5 w-3.5" />
                          )}
                          加入竞品
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy[row.url] !== undefined}
                          onClick={() => void sendToRag(row)}
                          title="送去 RAG 素材库"
                        >
                          {busy[row.url] === "rag" ? (
                            <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="mr-1 h-3.5 w-3.5" />
                          )}
                          送去 RAG
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {(result.terms.length > 0 || result.suggestions.length > 0 || result.answers.length > 0) && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">抽取信号</CardTitle>
                <CardDescription>
                  关键词扩展时会把这份词表喂给模型做 grounding,并据此标注关键词来源。
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {result.terms.length > 0 && (
                  <div>
                    <div className="mb-2 text-xs font-medium text-muted-foreground">
                      SERP 词表({result.terms.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {result.terms.map((t) => (
                        <span key={t} className="rounded bg-muted px-2 py-0.5 text-xs">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {result.suggestions.length > 0 && (
                  <div>
                    <div className="mb-2 text-xs font-medium text-muted-foreground">搜索建议</div>
                    <div className="flex flex-wrap gap-1.5">
                      {result.suggestions.map((s) => (
                        <span key={s} className="rounded bg-muted px-2 py-0.5 text-xs">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {result.answers.length > 0 && (
                  <div>
                    <div className="mb-2 text-xs font-medium text-muted-foreground">直接答案</div>
                    <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
                      {result.answers.map((a) => (
                        <li key={a}>{a}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
