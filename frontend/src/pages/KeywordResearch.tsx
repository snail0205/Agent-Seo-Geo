import { useEffect, useState } from "react"
    import { useNavigate } from "react-router-dom"
    import { AlertTriangle, PenTool } from "lucide-react"
    import { Button } from "@/components/ui/button"
    import { Input } from "@/components/ui/input"
    import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
    import { api } from "@/lib/api"
    import { useProject } from "@/lib/project"

    interface KeywordItem {
      id?: number
      keyword: string
      intent: string | null
      searchVolume: number
      kdScore?: number
      clusterId?: number | null
      clusterName?: string | null
      clusterSimilarity?: number | null
      priorityScore?: number
      source?: string
      /** SERP 依据词:命中真实搜索结果语料的哪些词(解释 source 判定) */
      groundedTerms?: string[] | null
    }

    interface ClusterMeta {
      method: "vector" | "label"
      embed_model?: string | null
      embed_provider?: string | null
      threshold?: number | null
    }

    interface AnalyzeResult {
      taskId: number | null
      projectId: number
      keywords: KeywordItem[]
      model: string | null
      provider: string | null
      latencyMs: number
      clustering?: ClusterMeta | null
      // 扩展时的 SERP grounding 状态。analyze 不走 SERP,这几个字段为 undefined。
      serpStatus?: string | null
      serpResultCount?: number
      serpMessage?: string | null
    }

    const INTENT_LABEL: Record<string, string> = {
      informational: "信息型",
      transactional: "交易型",
      navigational: "导航型",
      commercial: "商业调研",
    }

    function priorityTone(p: number) {
      if (p >= 70) return "bg-emerald-100 text-emerald-700"
      if (p >= 40) return "bg-amber-100 text-amber-700"
      return "bg-slate-100 text-slate-500"
    }

    function clusteringLabel(meta?: ClusterMeta | null) {
      if (!meta) return null
      if (meta.method === "vector") {
        return `向量相似度聚类${meta.embed_model ? ` · ${meta.embed_provider}/${meta.embed_model}` : ""}`
      }
      return "LLM 标签聚类"
    }

    function groupByCluster(items: KeywordItem[]): { name: string; items: KeywordItem[] }[] {
      const map = new Map<string, KeywordItem[]>()
      for (const k of items) {
        const key = k.clusterName ?? `未分组${k.clusterId != null ? ` #${k.clusterId}` : ""}`
        if (!map.has(key)) map.set(key, [])
        map.get(key)!.push(k)
      }
      return [...map.entries()]
        .map(([name, list]) => ({
          name,
          items: [...list].sort((a, b) => (b.priorityScore ?? 0) - (a.priorityScore ?? 0)),
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    }

    function KeywordRow({ k }: { k: KeywordItem }) {
      const navigate = useNavigate()
      const priority = k.priorityScore ?? 0
      function goWrite() {
        const params = new URLSearchParams({ keyword: k.keyword })
        if (k.intent) params.set("intent", k.intent)
        navigate(`/content?${params.toString()}`)
      }
      return (
        <li className="flex items-center justify-between gap-3 py-2">
          <div className="min-w-0">
            <p className="flex items-center gap-2 truncate text-sm font-medium">
              {k.keyword}
              {k.source === "serp" ? (
                <span
                  className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700"
                  title={
                    k.groundedTerms && k.groundedTerms.length > 0
                      ? `该词命中了真实搜索结果的语料词:${k.groundedTerms.join(" / ")}`
                      : "该词在真实 SERP 结果中出现过(有实际搜索依据)"
                  }
                >
                  SERP 依据
                  {k.groundedTerms && k.groundedTerms.length > 0 && (
                    <span className="ml-1 font-normal text-emerald-600">[{k.groundedTerms.join(" ")}]</span>
                  )}
                </span>
              ) : (
                <span
                  className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground"
                  title="该词由模型估算生成,未在 SERP 结果中得到印证"
                >
                  模型估算
                </span>
              )}
            </p>
            <p className="text-xs text-muted-foreground">
              搜索量 {k.searchVolume.toLocaleString()} · 竞争度 {k.kdScore ?? "-"}
              {k.intent && <span className="ml-1">· {INTENT_LABEL[k.intent] || k.intent}</span>}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {k.clusterSimilarity != null && (
              <span className="rounded bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-700" title="该词与所属簇质心的余弦相似度">
                {k.clusterSimilarity.toFixed(2)}
              </span>
            )}
            <span className={`rounded px-2 py-0.5 text-xs font-semibold ${priorityTone(priority)}`}>
              优先级 {priority}
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-xs"
              onClick={goWrite}
              title="用此关键词生成文章"
            >
              <PenTool className="mr-1 size-3.5" />
              写文章
            </Button>
          </div>
        </li>
      )
    }

    function ClusterList({ items, empty }: { items: KeywordItem[]; empty: string }) {
      if (items.length === 0) {
        return <p className="text-sm text-muted-foreground">{empty}</p>
      }
      const clusters = groupByCluster(items)
      return (
        <div className="space-y-4">
          {clusters.map((c) => (
            <div key={c.name}>
              <p className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                {c.name}
                <span className="rounded-full bg-muted px-1.5 py-px text-[10px]">{c.items.length}</span>
              </p>
              <ul className="divide-y rounded-lg border bg-card px-4">
                {c.items.map((k) => (
                  <KeywordRow key={k.id ?? k.keyword} k={k} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )
    }

    export default function KeywordResearch() {
      const [seedKeyword, setSeedKeyword] = useState("")
      const [loading, setLoading] = useState(false)
      const [expandResult, setExpandResult] = useState<AnalyzeResult | null>(null)
      const [stored, setStored] = useState<KeywordItem[]>([])
      const [loadingStored, setLoadingStored] = useState(false)
      const [analyzing, setAnalyzing] = useState(false)
      const [error, setError] = useState<string | null>(null)
      const [storedMeta, setStoredMeta] = useState<string | null>(null)

      const { currentProjectId } = useProject()

      async function handleExpand() {
        const seed = seedKeyword.trim()
        if (!seed || loading) return
        setLoading(true)
        setError(null)
        try {
          const data = await api<AnalyzeResult>("/api/keywords/expand", {
            method: "POST",
            body: JSON.stringify({ seed, count: 12, project_id: currentProjectId ?? undefined }),
          })
          setExpandResult(data)
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        } finally {
          setLoading(false)
        }
      }

      async function handleLoadStored() {
        setLoadingStored(true)
        setError(null)
        try {
          const data = await api<KeywordItem[]>(`/api/keywords${currentProjectId ? `?project_id=${currentProjectId}` : ""}`)
          setStored(data)
          setStoredMeta(null)
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        } finally {
          setLoadingStored(false)
        }
      }

      async function handleAnalyze() {
        if (!stored.length || analyzing) return
        setAnalyzing(true)
        setError(null)
        try {
          const data = await api<AnalyzeResult>("/api/keywords/analyze", {
            method: "POST",
            body: JSON.stringify({ project_id: currentProjectId ?? undefined }),
          })
          setStored(data.keywords)
          const clusterTxt = clusteringLabel(data.clustering)
          setStoredMeta(
            `${data.keywords.length} 个 · ${data.provider}/${data.model} · ${data.latencyMs}ms` +
              (clusterTxt ? ` · ${clusterTxt}` : ""),
          )
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        } finally {
          setAnalyzing(false)
        }
      }

      // 切换项目时清空并重新加载已存关键词
      useEffect(() => {
        setStored([])
        setStoredMeta(null)
        void handleLoadStored()
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [currentProjectId])

      return (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">关键词研究</h1>
            <p className="text-muted-foreground mt-1">
              种子词扩展 → 自动聚类 + 意图分类 + 优先级评分
            </p>
          </div>

          {error && <p className="text-sm text-red-600">{error}</p>}

          <Card>
            <CardHeader>
              <CardTitle>种子词扩展</CardTitle>
              <CardDescription>
                输入产品核心词,AI 将生成长尾词/疑问词/比较词,并自动聚类与评分
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-3">
                <Input
                  placeholder="输入种子关键词,如:best running shoes"
                  value={seedKeyword}
                  onChange={(e) => setSeedKeyword(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter") handleExpand() }}
                  className="max-w-md"
                  disabled={loading}
                />
                <Button onClick={handleExpand} disabled={loading}>
                  {loading ? "分析中…" : "开始分析"}
                </Button>
              </div>
              {expandResult && (
                <p className="text-xs text-muted-foreground">
                  {expandResult.keywords.length} 个结果 · {expandResult.provider}/{expandResult.model} ·{" "}
                  {expandResult.latencyMs}ms
                  {clusteringLabel(expandResult.clustering) && (
                    <span className="ml-1">· {clusteringLabel(expandResult.clustering)}</span>
                  )}
                  {expandResult.serpStatus === "ok" && (
                    <span className="ml-1">
                      · 真实 SERP 依据 {expandResult.serpResultCount ?? 0} 条结果
                    </span>
                  )}
                </p>
              )}
              {expandResult && expandResult.serpStatus !== "ok" && (
                <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/5 p-3 text-sm text-amber-700">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <div>
                    <div className="font-medium">本次为纯模型估算,未经真实搜索验证</div>
                    <div className="mt-0.5 text-amber-700/90">
                      {expandResult.serpMessage ?? "SERP 数据源不可用。"}
                    </div>
                    <div className="mt-0.5 text-xs text-amber-700/70">
                      启动 SearXNG 后,扩展出的词会带上「SERP 依据」标记
                    </div>
                  </div>
                </div>
              )}
              <ClusterList
                items={expandResult?.keywords ?? []}
                empty="暂无数据,请先输入种子词进行分析"
              />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>已存关键词聚类评分</CardTitle>
              <CardDescription>
                对已保存的关键词重新聚类与评分,无需再次扩展
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-3">
                <Button variant="outline" onClick={handleLoadStored} disabled={loadingStored}>
                  {loadingStored ? "加载中…" : "加载已存关键词"}
                </Button>
                <Button onClick={handleAnalyze} disabled={!stored.length || analyzing}>
                  {analyzing ? "聚类评分中…" : "聚类评分"}
                </Button>
              </div>
              {storedMeta && <p className="text-xs text-muted-foreground">{storedMeta}</p>}
              <ClusterList items={stored} empty="点击「加载已存关键词」查看库内数据" />
            </CardContent>
          </Card>
        </div>
      )
    }