import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { api } from "@/lib/api"

interface KeywordItem {
  id: number
  keyword: string
  intent: string | null
  searchVolume: number
}

interface ExpandResult {
  taskId: number
  projectId: number
  keywords: KeywordItem[]
  model: string | null
  provider: string | null
  latencyMs: number
}

const INTENT_LABEL: Record<string, string> = {
  informational: "信息型",
  transactional: "交易型",
  navigational: "导航型",
  commercial: "商业调研",
}

export default function KeywordResearch() {
  const [seedKeyword, setSeedKeyword] = useState("")
  const [loading, setLoading] = useState(false)
  const [keywords, setKeywords] = useState<KeywordItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [meta, setMeta] = useState<Pick<ExpandResult, "model" | "provider" | "latencyMs"> | null>(null)

  async function handleExpand() {
    const seed = seedKeyword.trim()
    if (!seed || loading) return
    setLoading(true)
    setError(null)
    try {
      const data = await api<ExpandResult>("/api/keywords/expand", {
        method: "POST",
        body: JSON.stringify({ seed, count: 10 }),
      })
      setKeywords(data.keywords)
      setMeta({ model: data.model, provider: data.provider, latencyMs: data.latencyMs })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">关键词研究</h1>
        <p className="text-muted-foreground mt-1">
          输入种子关键词,AI 自动扩展长尾词、分析搜索意图与竞争度
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>种子词扩展</CardTitle>
          <CardDescription>
            输入产品核心词,AI 将生成相关长尾词、疑问词和比较词
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="flex gap-3">
            <Input
              placeholder="输入种子关键词,如：best running shoes"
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
          {error && <p className="text-red-600 text-sm mt-3">{error}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>关键词列表</CardTitle>
          <CardDescription>
            {meta
              ? `${keywords.length} 个结果 · ${meta.provider}/${meta.model} · ${meta.latencyMs}ms`
              : "分析结果将展示在这里"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {keywords.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              暂无数据,请先输入种子词进行分析
            </p>
          ) : (
            <ul className="divide-y">
              {keywords.map((k) => (
                <li key={k.id} className="flex items-center justify-between py-2">
                  <span>{k.keyword}</span>
                  <span className="flex items-center gap-2">
                    {k.intent && (
                      <span className="text-xs px-2 py-0.5 rounded bg-muted">
                        {INTENT_LABEL[k.intent] || k.intent}
                      </span>
                    )}
                    <span className="text-xs text-muted-foreground">{k.searchVolume}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
