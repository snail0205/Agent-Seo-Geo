import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { api } from "@/lib/api"

  interface OutlineSection {
    type: string
    text: string
    suggestions?: string
  }

  interface OutlineData {
    title: string
    meta_description?: string
    sections: OutlineSection[]
  }

  interface OutlineResult {
    taskId: number
    projectId: number
    outline: OutlineData
    ragChunks: number
    model: string | null
    provider: string | null
    latencyMs: number
  }

  interface ArticleResult {
    taskId: number
    article: {
      id: number
      title: string
      html: string
      model: string | null
      provider: string | null
      latencyMs: number
    }
  }

  const INTENTS = [
    { value: "", label: "自动判断" },
    { value: "informational", label: "信息型" },
    { value: "commercial", label: "商业调研" },
    { value: "transactional", label: "交易型" },
    { value: "navigational", label: "导航型" },
  ]

  export default function ContentWorkbench() {
    const [keyword, setKeyword] = useState("")
    const [intent, setIntent] = useState("")
    const [withRag, setWithRag] = useState(true)

    const [outlineResult, setOutlineResult] = useState<OutlineResult | null>(null)
    const [article, setArticle] = useState<ArticleResult["article"] | null>(null)
    const [outlineLoading, setOutlineLoading] = useState(false)
    const [articleLoading, setArticleLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)

    async function handleOutline() {
      const k = keyword.trim()
      if (!k || outlineLoading) return
      setOutlineLoading(true)
      setArticle(null)
      setError(null)
      try {
        const data = await api<OutlineResult>("/api/articles/outline", {
          method: "POST",
          body: JSON.stringify({ keyword: k, intent: intent || undefined, with_rag: withRag }),
        })
        setOutlineResult(data)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setOutlineLoading(false)
      }
    }

    async function handleArticle() {
      if (!outlineResult || articleLoading) return
      setArticleLoading(true)
      setError(null)
      try {
        const data = await api<ArticleResult>("/api/articles", {
          method: "POST",
          body: JSON.stringify({
            keyword: keyword.trim(),
            outline: outlineResult.outline,
            context_chunks: [],
            project_id: outlineResult.projectId,
          }),
        })
        setArticle(data.article)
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
            基于关键词与 RAG 检索生成大纲和 GEO 友好的结构化长文
          </p>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>1. 生成大纲</CardTitle>
            <CardDescription>输入目标关键词,AI 结合搜索意图与参考资料输出 H2/H3 大纲</CardDescription>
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
                {outlineLoading ? "生成中…" : "生成大纲"}
              </Button>
            </div>
            {error && <p className="text-red-600 text-sm">{error}</p>}
          </CardContent>
        </Card>

        {outlineResult && (
          <Card>
            <CardHeader>
              <CardTitle>2. 文章大纲</CardTitle>
              <CardDescription>
                {outlineResult.provider}/{outlineResult.model} · {outlineResult.latencyMs}ms · RAG 素材 {outlineResult.ragChunks} 条
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <p className="text-xs text-muted-foreground uppercase">H1 标题</p>
                <p className="text-lg font-semibold">{outlineResult.outline.title}</p>
              </div>
              {outlineResult.outline.meta_description && (
                <div>
                  <p className="text-xs text-muted-foreground uppercase">Meta 描述</p>
                  <p className="text-sm text-muted-foreground">{outlineResult.outline.meta_description}</p>
                </div>
              )}
              <ul className="space-y-2">
                {outlineResult.outline.sections.map((s, i) => (
                  <li key={i} className="rounded-md border p-3">
                    <p className="text-sm font-medium">
                      <span className="text-muted-foreground mr-2">{s.type.toUpperCase()}</span>
                      {s.text}
                    </p>
                    {s.suggestions && (
                      <p className="text-xs text-muted-foreground mt-1">{s.suggestions}</p>
                    )}
                  </li>
                ))}
              </ul>
              <Button onClick={handleArticle} disabled={articleLoading}>
                {articleLoading ? "写作中…" : "生成完整文章"}
              </Button>
            </CardContent>
          </Card>
        )}

        {article && (
          <Card>
            <CardHeader>
              <CardTitle>3. 生成结果</CardTitle>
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
            </CardContent>
          </Card>
        )}
      </div>
    )
  }