import { useEffect, useState } from "react"
  import { useSearchParams } from "react-router-dom"
  import { Button } from "@/components/ui/button"
  import { Input } from "@/components/ui/input"
  import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
  import { ArrowDown, ArrowUp, Check, Loader2, Plus, ShieldCheck, Sparkles, Trash2 } from "lucide-react"
  import { cn } from "@/lib/utils"
  import { api } from "@/lib/api"

  interface EditableSection {
    type: string
    text: string
    suggestions: string
  }

  interface EditableOutline {
    title: string
    meta_description: string
    sections: EditableSection[]
  }

  interface OutlineResult {
    taskId: number
    projectId: number
    outline: EditableOutline
    ragChunks: number
    model: string | null
    provider: string | null
    latencyMs: number
  }

  interface ArticleResult {
    taskId: number
    pendingReview: boolean
    article: {
      id: number
      title: string
      html: string
      model: string | null
      provider: string | null
      latencyMs: number
    }
    seo: {
      score: number | null
      issues: AuditIssue[]
      suggestions: string[]
    }
  }

  interface AuditIssue {
    type: string
    severity: "high" | "medium" | "low"
    message: string
    suggestion: string
  }

  interface SeoResult {
    score: number | null
    issues: AuditIssue[]
    suggestions: string[]
  }

  const INTENTS = [
    { value: "", label: "自动判断" },
    { value: "informational", label: "信息型" },
    { value: "commercial", label: "商业调研" },
    { value: "transactional", label: "交易型" },
    { value: "navigational", label: "导航型" },
  ]

  const SEVERITY_META: Record<string, { label: string; badge: string }> = {
    high: { label: "严重", badge: "bg-red-100 text-red-700" },
    medium: { label: "中等", badge: "bg-amber-100 text-amber-700" },
    low: { label: "轻微", badge: "bg-slate-100 text-slate-600" },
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

  function scoreColor(score: number) {
    if (score >= 80) return "text-green-600"
    if (score >= 60) return "text-amber-600"
    return "text-red-600"
  }

  export default function ContentWorkbench() {
    const [searchParams] = useSearchParams()
    const [keyword, setKeyword] = useState(() => searchParams.get("keyword") ?? "")
    const [intent, setIntent] = useState(() => searchParams.get("intent") ?? "")
    const [withRag, setWithRag] = useState(true)

    const [outlineSource, setOutlineSource] = useState<OutlineResult | null>(null)
    const [editableOutline, setEditableOutline] = useState<EditableOutline | null>(null)
    const [article, setArticle] = useState<ArticleResult["article"] | null>(null)
    const [audit, setAudit] = useState<SeoResult | null>(null)

    const [outlineLoading, setOutlineLoading] = useState(false)
    const [articleLoading, setArticleLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)

    // 从关键词研究页跳转过来时，按 URL 参数预填关键词与意图
    useEffect(() => {
      const kw = searchParams.get("keyword")
      const it = searchParams.get("intent")
      if (kw) setKeyword(kw)
      if (it) setIntent(it)
    }, [searchParams])

    function updateOutline(patch: Partial<EditableOutline>) {
      setEditableOutline((prev) => (prev ? { ...prev, ...patch } : prev))
    }

    function updateSection(i: number, patch: Partial<EditableSection>) {
      setEditableOutline((prev) => {
        if (!prev) return prev
        const sections = prev.sections.map((s, idx) => (idx === i ? { ...s, ...patch } : s))
        return { ...prev, sections }
      })
    }

    function addSection() {
      setEditableOutline((prev) => {
        if (!prev) return prev
        return { ...prev, sections: [...prev.sections, { type: "h2", text: "", suggestions: "" }] }
      })
    }

    function removeSection(i: number) {
      setEditableOutline((prev) => {
        if (!prev) return prev
        return { ...prev, sections: prev.sections.filter((_, idx) => idx !== i) }
      })
    }

    function moveSection(i: number, dir: -1 | 1) {
      setEditableOutline((prev) => {
        if (!prev) return prev
        const target = i + dir
        if (target < 0 || target >= prev.sections.length) return prev
        const sections = [...prev.sections]
        ;[sections[i], sections[target]] = [sections[target], sections[i]]
        return { ...prev, sections }
      })
    }

    async function handleOutline() {
      const k = keyword.trim()
      if (!k || outlineLoading) return
      setOutlineLoading(true)
      setArticle(null)
      setAudit(null)
      setError(null)
      try {
        const data = await api<OutlineResult>("/api/articles/outline", {
          method: "POST",
          body: JSON.stringify({ keyword: k, intent: intent || undefined, with_rag: withRag }),
        })
        setOutlineSource(data)
        setEditableOutline({
          title: data.outline.title ?? "",
          meta_description: data.outline.meta_description ?? "",
          sections: (data.outline.sections ?? []).map((s) => ({
            type: s.type ?? "h2",
            text: s.text ?? "",
            suggestions: s.suggestions ?? "",
          })),
        })
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setOutlineLoading(false)
      }
    }

    async function handleArticle() {
      if (!editableOutline || articleLoading) return
      setArticleLoading(true)
      setAudit(null)
      setError(null)
      try {
        const data = await api<ArticleResult>("/api/articles", {
          method: "POST",
          body: JSON.stringify({
            keyword: keyword.trim(),
            outline: editableOutline,
            context_chunks: [],
            project_id: outlineSource?.projectId,
          }),
        })
        setArticle(data.article)
        setAudit(data.seo)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setArticleLoading(false)
      }
    }

    async function copyHtml() {
      if (!article) return
      await navigator.clipboard.writeText(article.html)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }

    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">AI 内容写作</h1>
          <p className="text-muted-foreground mt-1">
            大纲生成后人工审核确认,再生成正文,生成后自动 SEO 自检评分
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>1. 生成大纲</CardTitle>
            <CardDescription>输入目标关键词,AI 结合搜索意图输出 H2/H3 大纲,生成后可人工修改</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex gap-3 flex-wrap">
              <Input
                placeholder="目标关键词,如：best budget running shoes"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") handleOutline() }}
                className="max-w-md"
                disabled={outlineLoading}
              />
              <select
                value={intent}
                onChange={(e) => setIntent(e.target.value)}
                className="rounded-md border bg-background px-3 py-2 text-sm"
                disabled={outlineLoading}
              >
                {INTENTS.map((it) => (
                  <option key={it.value} value={it.value}>{it.label}</option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={withRag}
                  onChange={(e) => setWithRag(e.target.checked)}
                  disabled={outlineLoading}
                />
                参考 RAG 素材
              </label>
              <Button onClick={handleOutline} disabled={outlineLoading}>
                {outlineLoading ? <Loader2 className="mr-1 size-4 animate-spin" /> : null}
                {outlineLoading ? "生成中…" : "生成大纲"}
              </Button>
            </div>
            {searchParams.get("keyword") && (
              <p className="flex items-center gap-1.5 text-xs text-[#7E67F6]">
                <Sparkles className="size-3.5" />
                已从关键词研究带入：{searchParams.get("keyword")}，确认后点「生成大纲」
              </p>
            )}
            {error && <p className="text-red-600 text-sm">{error}</p>}
          </CardContent>
        </Card>

        {outlineSource && editableOutline && (
          <Card>
            <CardHeader>
              <CardTitle>2. 大纲审核</CardTitle>
              <CardDescription>
                {outlineSource.provider}/{outlineSource.model} · {outlineSource.latencyMs}ms · RAG 素材 {outlineSource.ragChunks} 条
                — 确认前可修改标题、描述与章节,审核通过后再生成正文
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <label className="block text-sm">
                <span className="text-xs text-muted-foreground uppercase">H1 标题</span>
                <Input
                  className="mt-1"
                  value={editableOutline.title}
                  onChange={(e) => updateOutline({ title: e.target.value })}
                  disabled={articleLoading}
                />
              </label>
              <label className="block text-sm">
                <span className="text-xs text-muted-foreground uppercase">Meta 描述</span>
                <Input
                  className="mt-1"
                  value={editableOutline.meta_description}
                  onChange={(e) => updateOutline({ meta_description: e.target.value })}
                  disabled={articleLoading}
                />
              </label>

              <div>
                <div className="mb-2 flex items-center justify-between">
                  <p className="text-xs text-muted-foreground uppercase">章节</p>
                  <Button size="sm" variant="outline" onClick={addSection} disabled={articleLoading}>
                    <Plus className="mr-1 size-3.5" /> 添加章节
                  </Button>
                </div>
                <ul className="space-y-2">
                  {editableOutline.sections.map((s, i) => (
                    <li key={i} className="rounded-md border p-3 space-y-2">
                      <div className="flex items-center gap-2">
                        <select
                          value={s.type}
                          onChange={(e) => updateSection(i, { type: e.target.value })}
                          className="rounded-md border bg-background px-2 py-2 text-sm"
                          disabled={articleLoading}
                        >
                          <option value="h2">H2</option>
                          <option value="h3">H3</option>
                        </select>
                        <Input
                          value={s.text}
                          onChange={(e) => updateSection(i, { text: e.target.value })}
                          placeholder="章节标题"
                          disabled={articleLoading}
                        />
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={() => moveSection(i, -1)}
                            disabled={i === 0 || articleLoading}
                            title="上移"
                          >
                            <ArrowUp className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            onClick={() => moveSection(i, 1)}
                            disabled={i === editableOutline.sections.length - 1 || articleLoading}
                            title="下移"
                          >
                            <ArrowDown className="size-3.5" />
                          </Button>
                          <Button
                            size="icon-sm"
                            variant="ghost"
                            className="text-red-500 hover:text-red-600"
                            onClick={() => removeSection(i)}
                            disabled={articleLoading}
                            title="删除章节"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </div>
                      <Input
                        value={s.suggestions}
                        onChange={(e) => updateSection(i, { suggestions: e.target.value })}
                        placeholder="写作建议(可选)"
                        className="text-sm"
                        disabled={articleLoading}
                      />
                    </li>
                  ))}
                </ul>
              </div>

              <Button onClick={handleArticle} disabled={articleLoading}>
                {articleLoading ? (
                  <Loader2 className="mr-1 size-4 animate-spin" />
                ) : (
                  <Check className="mr-1 size-4" />
                )}
                {articleLoading ? "写作中…" : "确认大纲并生成正文"}
              </Button>
            </CardContent>
          </Card>
        )}

        {article && (
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2">
                <CardTitle>3. 生成结果</CardTitle>
              </div>
              <CardDescription>
                {article.provider}/{article.model} · {article.latencyMs}ms
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Button variant="outline" size="sm" onClick={copyHtml}>
                {copied ? "已复制" : "复制 HTML"}
              </Button>
              <div className="rounded-md border bg-muted/30 p-4">
                <iframe
                  title="文章预览"
                  sandbox=""
                  srcDoc={article.html}
                  className="w-full min-h-[420px] bg-white rounded"
                />
              </div>

              {audit && (
                <div className="rounded-md border p-4 space-y-3">
                  {audit.score != null && audit.score < 80 && (
                    <p className="flex items-center gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200/70">
                      <ShieldCheck className="size-4 shrink-0" />
                      自检分数低于 80,已同步到任务中心并标记为「待审核」,确认优化后再发布。
                    </p>
                  )}
                  <div className="flex items-center gap-4">
                    {audit.score != null ? (
                      <span className={cn("text-4xl font-bold", scoreColor(audit.score))}>{audit.score}</span>
                    ) : (
                      <span className="text-4xl font-bold text-slate-400">—</span>
                    )}
                    <div>
                      <p className="flex items-center gap-1 text-sm font-medium text-slate-900">
                        <ShieldCheck className="size-4 text-[#7E67F6]" /> SEO 自检评分
                      </p>
                      <p className="text-xs text-slate-500">
                        {audit.score == null
                          ? "自检未能完成,文章已保存为草稿,可在任务中心查看"
                          : `${audit.score >= 80 ? "优秀" : audit.score >= 60 ? "待优化" : "需修复"} · ${audit.issues.length} 个问题`}
                      </p>
                    </div>
                  </div>

                  {audit.issues.length > 0 ? (
                    <ul className="space-y-2">
                      {audit.issues.map((it, i) => (
                        <li key={i} className="rounded-md border p-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", SEVERITY_META[it.severity].badge)}>
                              {SEVERITY_META[it.severity].label}
                            </span>
                            <span className="text-xs text-slate-400">{CATEGORY_LABELS[it.type] ?? it.type}</span>
                            <span className="text-sm font-medium">{it.message}</span>
                          </div>
                          <p className="text-xs text-slate-500 mt-1">{it.suggestion}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-slate-500">未发现结构问题</p>
                  )}

                  {audit.suggestions.length > 0 && (
                    <ul className="list-disc pl-5 space-y-1 text-sm">
                      {audit.suggestions.map((s, i) => (
                        <li key={i}>{s}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    )
  }