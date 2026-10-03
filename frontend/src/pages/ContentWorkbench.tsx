  import { useEffect, useRef, useState } from "react"
  import { Link, useSearchParams } from "react-router-dom"
  import { Button } from "@/components/ui/button"
  import { Input } from "@/components/ui/input"
  import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
  import { ArrowDown, ArrowRight, ArrowUp, Check, Loader2, Plus, RefreshCw, Scale, ShieldCheck, Sparkles, Trash2, Wand2, X } from "lucide-react"
  import { cn } from "@/lib/utils"
  import { api } from "@/lib/api"
  import { useProject } from "@/lib/project"
  import { isTerminalStatus, useTaskStream, type TaskProgressEvent } from "@/lib/task-stream"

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
    /** 勾选「落库并人工确认」时后端才返回:大纲已存成 outline_review 文章 */
    articleId?: number | null
    status?: string | null
  }

  interface StageFragment {
    key: string
    kind: string
    heading: string
    status: "ok" | "degraded"
    retries: number
    html: string
    provider?: string | null
    model?: string | null
    latency_ms?: number
  }

  interface ArticleResult {
    taskId: number
    pendingReview: boolean
    fragments?: StageFragment[] | null
    degraded?: string[]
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
    geo?: GeoReport | null
    issues: AuditIssue[]
    suggestions: string[]
  }

  interface ChatModelOption {
      id: number
      provider: string
      modelName: string
      capability: string
      isActive: boolean
  }

  interface GeoReport {
      score: number
      checks: Array<{ label: string; ok: boolean; detail: string }>
  }

  interface CompareCandidate {
      provider: string
      model: string
      html: string
      latencyMs: number
      error?: string
      seo: {
        score: number
        geo: GeoReport
        issues: AuditIssue[]
        suggestions: string[]
      }
  }

  interface CompareResult {
      taskId: number
      projectId: number
      bestIndex: number
      results: CompareCandidate[]
  }

  interface RewriteSuggestion {
      category: string
      target: string
      issue: string
      current: string
      recommendation: string
      reason: string
  }

  interface RewriteResult {
      taskId: number
      suggestions: RewriteSuggestion[]
      model?: string | null
      provider?: string | null
      latencyMs?: number
      modelError?: string | null
      auditScore?: number | null
      issueCount?: number
  }

  /**
   * worker 写进 ai_tasks.output_json 的**原始**结构。
   *
   * 刻意全部声明为 unknown 而不是 any:这些数据跨了进程边界(worker 落库 → 这里还原),
   * 而且历史任务形状不同(老任务只有 seo_score/geo_score 汇总字段),所以每个字段
   * 都必须当成"可能缺失、可能是任何类型"来收敛。用 any 会让下面所有的 Number()/String()
   * 兜底看起来像多余的,一旦 worker 侧改了字段名,这里静默变成 undefined 而不报错。
   */
  interface RawTaskOutput {
      html?: unknown
      changes?: unknown
      geo_before?: unknown
      geo_after?: unknown
      audit_before?: unknown
      audit_after?: unknown
      provider?: unknown
      model?: unknown
      latency_ms?: unknown
      project_id?: unknown
      best_index?: unknown
      results?: unknown
  }

  /** output_json.results[] 里单个候选稿的原始形状 */
  interface RawCompareCandidate {
      provider?: unknown
      model?: unknown
      html?: unknown
      latency_ms?: unknown
      error?: unknown
      seo?: { score?: unknown; geo?: unknown; checks?: unknown; issues?: unknown; suggestions?: unknown } | null
      /** 老任务:汇总分数直接挂在候选上,没有嵌套的 seo 对象 */
      seo_score?: unknown
      geo_score?: unknown
  }

  interface GeoEnhanceResult {
        taskId: number
        html: string
        changes: Array<{ type: string; action: string; detail: string }>
        geoBefore: GeoReport | null
        geoAfter: GeoReport | null
        auditBefore: SeoResult | null
        auditAfter: SeoResult | null
        model: string | null
        provider: string | null
        latencyMs: number
  }

  interface RagSource {
        source_url: string
        chunk_count: number
        first_indexed_at?: string | null
        last_indexed_at?: string | null
  }

  interface RagIndexResult {
        taskId: number
        projectId: number
        urls: number
        indexedUrls: number
        chunks: number
        failed: Array<{ url: string; error: string }>
  }

  interface RagIndexTextResult {
        taskId: number
        projectId: number
        sourceName: string
        chunks: number
        failed: Array<{ source_name: string; error: string }>
  }

  /** 后台执行的任务归属哪一块 UI —— 终态后要按它把产物回填到对应面板 */
  type AsyncKind = "article" | "geo" | "compare"

  interface BackgroundTask {
    id: number
    kind: AsyncKind
    status: string
    stage: string | null
    progress: number
    message: string | null
  }

  /** GET /api/tasks/:id 的返回(只取这里用得到的字段) */
  interface TaskDetail {
    id: number
    taskType: string
    status: string
    outputJson: Record<string, unknown> | null
    errorMessage: string | null
  }

  /**
   * 后台任务进度条(PRD 4:入队即返回,进度走 SSE)。
   * 三处「后台执行」共用同一块 UI,避免每个面板各写一份状态显示。
   */
  function AsyncTaskPanel({ task, doneHint }: { task: BackgroundTask; doneHint: string }) {
    const busy = !isTerminalStatus(task.status)
    return (
      <div className="rounded-md bg-indigo-50 p-3 text-xs text-indigo-800 ring-1 ring-indigo-100">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1.5">
            {busy && <Loader2 className="size-3 animate-spin" />}
            后台任务 #{task.id} · {task.stage ?? "—"} · {task.progress}%
          </span>
          <span className="font-medium">
            {task.status === "completed"
              ? doneHint
              : task.status === "failed"
                ? "执行失败,详情见任务中心"
                : task.status === "canceled"
                  ? "已取消"
                  : task.status === "queued"
                    ? "排队中"
                    : "执行中"}
          </span>
        </div>
        {task.message && <p className="mt-1 text-indigo-700">{task.message}</p>}
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/70">
          <div
            className="h-full rounded-full bg-indigo-500 transition-all duration-500"
            style={{ width: `${task.progress}%` }}
          />
        </div>
      </div>
    )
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
  const GEO_LABELS: Record<string, string> = {
      answer_block: "顶部直接答案块",
      list_structure: "列表结构",
      table_structure: "表格结构",
      faq_structure: "FAQ 结构",
      schema_jsonld: "JSON-LD Schema",
    }
  const REWRITE_CATEGORY_LABELS: Record<string, string> = {
      title: "标题",
      meta: "Meta 描述",
      h1: "H1",
      hierarchy: "标题层级",
      paragraph: "正文段落",
      keyword: "关键词",
      schema: "结构化数据",
      alt: "图片 Alt",
      length: "正文长度",
      general: "综合",
    }

  function parseModel(key: string): { provider: string; model: string } | null {
      const idx = key.indexOf("::")
      if (idx <= 0) return null
      return { provider: key.slice(0, idx), model: key.slice(idx + 2) }
    }

  function stripHtml(html: string) {
      const div = document.createElement("div")
      div.innerHTML = html
      return (div.textContent ?? "").trim()
  }

  function wordCount(html: string) {
      return stripHtml(html).split(/\s+/).filter(Boolean).length
  }

  function scoreColor(score: number) {
    if (score >= 80) return "text-green-600"
    if (score >= 60) return "text-amber-600"
    return "text-red-600"
  }

  const STAGE_LABELS: Record<string, string> = {
    intro: "引言 / 直接答案",
    section: "正文小节",
    faq: "常见问题 FAQ",
  }

  // 与后端 generate_article_staged 拼装规则保持一致,便于单段重生成后整篇重建
  function rebuildArticleHtml(title: string, frags: StageFragment[]): string {
    const body = frags
      .map((f) => f.html)
      .filter(Boolean)
      .join("\n")
    return title ? `<h1>${title}</h1>\n${body}` : body
  }

  export default function ContentWorkbench() {
    const [searchParams] = useSearchParams()
    const [keyword, setKeyword] = useState(() => searchParams.get("keyword") ?? "")
    const [intent, setIntent] = useState(() => searchParams.get("intent") ?? "")
    const [withRag, setWithRag] = useState(true)
    /**
     * 勾选后大纲不再只是前端内存里的草稿,而是落库成 outline_review 文章走人工确认门
     * (PRD 7.4)。不勾则保持老行为:大纲只随响应返回,直接进「生成正文」。
     */
    const [persistOutline, setPersistOutline] = useState(false)

    const { currentProjectId } = useProject()

    const [outlineSource, setOutlineSource] = useState<OutlineResult | null>(null)
    const [editableOutline, setEditableOutline] = useState<EditableOutline | null>(null)
    const [article, setArticle] = useState<ArticleResult["article"] | null>(null)
    const [audit, setAudit] = useState<SeoResult | null>(null)

    const [outlineLoading, setOutlineLoading] = useState(false)
    const [articleLoading, setArticleLoading] = useState(false)
    // 后台执行(PRD 4 异步化):正文生成是本地模型最慢的一段(十几秒到几分钟),
    // 勾选后交给 worker 跑,页面只订阅 SSE 进度,不再阻塞
    const [asyncArticle, setAsyncArticle] = useState(false)
    // 另外两条长任务通道:GEO 增强 = 一次模型改写 + 两次审计;
    // 多模型对比 = 顺序跑两个模型的生成 + 自检。都是分钟级,同样给「后台执行」开关。
    const [asyncGeo, setAsyncGeo] = useState(false)
    const [asyncCompare, setAsyncCompare] = useState(false)
    const [asyncTask, setAsyncTask] = useState<BackgroundTask | null>(null)
    // 已回填过结果的任务 id:终态事件可能重复到达(SSE 首帧快照 + 尾帧),避免重复取产物
    const appliedTaskRef = useRef<number | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [copied, setCopied] = useState(false)
    const [chatModels, setChatModels] = useState<ChatModelOption[]>([])
    const [modelA, setModelA] = useState("")
    const [modelB, setModelB] = useState("")
    const [comparing, setComparing] = useState(false)
    const [compareResult, setCompareResult] = useState<CompareResult | null>(null)
    const [previewIndex, setPreviewIndex] = useState<number | null>(null)
    const [pickLoading, setPickLoading] = useState(false)
    const [rewriteLoading, setRewriteLoading] = useState(false)
    const [rewriteResult, setRewriteResult] = useState<RewriteResult | null>(null)
    const [rewriteCopiedIndex, setRewriteCopiedIndex] = useState<number | null>(null)
    const [geoEnhancing, setGeoEnhancing] = useState(false)
    const [geoResult, setGeoResult] = useState<GeoEnhanceResult | null>(null)
    const [savingEnhanced, setSavingEnhanced] = useState(false)
    const [showEnhancedPreview, setShowEnhancedPreview] = useState(false)
    const [ragUrls, setRagUrls] = useState("")
    const [ragTextName, setRagTextName] = useState("")
    const [ragText, setRagText] = useState("")
    const [ragSources, setRagSources] = useState<RagSource[]>([])
    const [ragIndexing, setRagIndexing] = useState(false)
    const [ragIndexingText, setRagIndexingText] = useState(false)
    const [ragMessage, setRagMessage] = useState<string | null>(null)
    const [ragDeletingUrl, setRagDeletingUrl] = useState<string | null>(null)
    const [ragClearing, setRagClearing] = useState(false)
    const [fragments, setFragments] = useState<StageFragment[] | null>(null)
    const [regenKey, setRegenKey] = useState<string | null>(null)
    const [fragNotice, setFragNotice] = useState<string | null>(null)

    // 从关键词研究页跳转过来时，按 URL 参数预填关键词与意图
    useEffect(() => {
      const kw = searchParams.get("keyword")
      const it = searchParams.get("intent")
      if (kw) setKeyword(kw)
      if (it) setIntent(it)
    }, [searchParams])
    
    useEffect(() => {
        api<ChatModelOption[]>("/api/model-configs?capability=chat")
          .then((rows) => {
            const active = rows.filter((r) => r.isActive)
            setChatModels(active)
            if (active[0]) setModelA(`${active[0].provider}::${active[0].modelName}`)
            if (active[1]) setModelB(`${active[1].provider}::${active[1].modelName}`)
            else if (active[0]) setModelB(`${active[0].provider}::${active[0].modelName}`)
          })
          .catch(() => {})
    }, [])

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

    // 订阅后台任务进度。终态时传 null 关闭订阅,避免连接一直挂着。
    useTaskStream(
      asyncTask && !isTerminalStatus(asyncTask.status) ? asyncTask.id : null,
      true,
      (e: TaskProgressEvent) => {
        setAsyncTask((prev) => ({
          id: e.taskId,
          // 首帧快照也可能直接是终态,此时 prev 已经有了 kind
          kind: prev?.kind ?? "article",
          status: e.status,
          stage: e.stage,
          progress: e.progress,
          message: e.message ?? null,
        }))
      },
    )

    /** 某类后台任务是否正在跑(用来禁用重复入队的按钮) */
    function asyncBusy(kind: AsyncKind): boolean {
      return !!asyncTask && asyncTask.kind === kind && !isTerminalStatus(asyncTask.status)
    }

    /**
     * 后台任务终态后回填产物。
     *
     * worker 是独立进程,结果不会顺着 HTTP 响应回来:异步路径只有一个 taskId,
     * 产物只能从 ai_tasks.output_json 取(worker 侧已把 html / 审计一并落库)。
     * 这里按任务类型还原成与同步接口同形的结构,后面的渲染、「采用此版本」
     * 「保存为草稿」逻辑全部复用,不需要为异步分叉一套 UI。
     */
    async function applyAsyncResult(taskId: number, kind: AsyncKind) {
      try {
        const row = await api<TaskDetail>(`/api/tasks/${taskId}`)
        const out = (row.outputJson ?? {}) as RawTaskOutput
        if (row.taskType === "geo_enhance" || kind === "geo") {
          setGeoResult({
            taskId,
            html: String(out.html ?? ""),
            changes: (out.changes ?? []) as GeoEnhanceResult["changes"],
            geoBefore: (out.geo_before ?? null) as GeoReport | null,
            geoAfter: (out.geo_after ?? null) as GeoReport | null,
            auditBefore: (out.audit_before ?? null) as SeoResult | null,
            auditAfter: (out.audit_after ?? null) as SeoResult | null,
            provider: (out.provider ?? null) as string | null,
            model: (out.model ?? null) as string | null,
            latencyMs: Number(out.latency_ms ?? 0),
          })
          return
        }
        if (row.taskType === "article_compare" || kind === "compare") {
          const raw = Array.isArray(out.results) ? (out.results as RawCompareCandidate[]) : []
          setPreviewIndex(null)
          setCompareResult({
            taskId,
            projectId: Number(out.project_id ?? 0),
            bestIndex: Number(out.best_index ?? -1),
            results: raw.map((r) => {
              const seo = r.seo ?? {}
              const geo = (seo.geo ?? {}) as { score?: unknown; checks?: unknown }
              return {
                provider: String(r.provider ?? ""),
                model: String(r.model ?? ""),
                html: String(r.html ?? ""),
                latencyMs: Number(r.latency_ms ?? 0),
                // worker 侧失败时 error 是字符串;非字符串(老数据/异常形状)统一转成字符串,
                // 而不是原样透传给 UI(那里按 string 渲染)
                error: r.error == null ? undefined : typeof r.error === "string" ? r.error : String(r.error),
                // 老任务的 output_json 只有汇总字段(seo_score/geo_score),一并兼容
                seo: {
                  score: Number(seo.score ?? r.seo_score ?? 0),
                  geo: {
                    score: Number(geo.score ?? r.geo_score ?? 0),
                    checks: (geo.checks ?? []) as GeoReport["checks"],
                  },
                  issues: (seo.issues ?? []) as AuditIssue[],
                  suggestions: (seo.suggestions ?? []) as string[],
                },
              }
            }),
          })
        }
      } catch (e) {
        setError(`后台任务已结束,但结果回填失败:${e instanceof Error ? e.message : String(e)}(可在任务中心查看)`)
      }
    }

    // 终态事件到达后取一次产物。重复的终态事件用 appliedTaskRef 去重。
    useEffect(() => {
      const t = asyncTask
      if (!t || !isTerminalStatus(t.status)) return
      if (t.status !== "completed" || appliedTaskRef.current === t.id) return
      appliedTaskRef.current = t.id
      void applyAsyncResult(t.id, t.kind)
    }, [asyncTask])

    /**
     * 异步生成正文(PRD 4):立即拿到 taskId,真实执行在 worker 进程,
     * 进度由 SSE 回推;正文直接落文章库,不占用当前页面的加载状态。
     */
    async function handleArticleAsync() {
      if (!editableOutline) return
      setError(null)
      try {
        const data = await api<{ taskId: number; queuePosition: number }>("/api/tasks", {
          method: "POST",
          body: JSON.stringify({
            task_type: "article_generate",
            project_id: currentProjectId ?? outlineSource?.projectId,
            payload: {
              keyword: keyword.trim(),
              outline: editableOutline,
              with_rag: withRag,
              staged: true,
            },
          }),
        })
        setAsyncTask({
          id: data.taskId,
          kind: "article",
          status: "queued",
          stage: "queued",
          progress: 0,
          message: `已入队,前方还有 ${data.queuePosition} 个任务`,
        })
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }

    /** 多模型对比的异步入口:两个模型顺序生成 + 各自 SEO/GEO 自检,分钟级 */
    async function handleCompareAsync() {
      if (!editableOutline) return
      const a = parseModel(modelA)
      const b = parseModel(modelB)
      if (!a || !b) return
      setError(null)
      try {
        const data = await api<{ taskId: number; queuePosition: number }>("/api/tasks", {
          method: "POST",
          body: JSON.stringify({
            task_type: "article_compare",
            project_id: currentProjectId ?? outlineSource?.projectId,
            payload: {
              keyword: keyword.trim(),
              outline: editableOutline,
              with_rag: withRag,
              // 模型在入队时定死:跑的过程中改下拉框不会影响已提交的任务
              models: [a, b],
            },
          }),
        })
        setCompareResult(null)
        setPreviewIndex(null)
        setAsyncTask({
          id: data.taskId,
          kind: "compare",
          status: "queued",
          stage: "queued",
          progress: 0,
          message: `已入队,前方还有 ${data.queuePosition} 个任务`,
        })
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }

    /** GEO 增强的异步入口:一次模型改写 + 增强前后两次审计 */
    async function handleGeoEnhanceAsync() {
      if (!article) return
      setError(null)
      try {
        const data = await api<{ taskId: number; queuePosition: number }>("/api/tasks", {
          method: "POST",
          body: JSON.stringify({
            task_type: "geo_enhance",
            project_id: currentProjectId ?? outlineSource?.projectId,
            payload: {
              // 正文随 payload 入队(worker 不回查文章),因此后台跑的就是入队那一刻的版本
              html: article.html,
              keyword: keyword.trim() || undefined,
              provider: article.provider || undefined,
              model: article.model || undefined,
            },
          }),
        })
        setGeoResult(null)
        setAsyncTask({
          id: data.taskId,
          kind: "geo",
          status: "queued",
          stage: "queued",
          progress: 0,
          message: `已入队,前方还有 ${data.queuePosition} 个任务`,
        })
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }

    async function handleOutline() {
      const k = keyword.trim()
      if (!k || outlineLoading) return
      setOutlineLoading(true)
      setArticle(null)
      setAudit(null)
      setCompareResult(null)
      setGeoResult(null)
      setFragments(null)
      setFragNotice(null)
      setPreviewIndex(null)
      setError(null)
      try {
        const data = await api<OutlineResult>("/api/articles/outline", {
          method: "POST",
          body: JSON.stringify({
            keyword: k,
            intent: intent || undefined,
            with_rag: withRag,
            persist: persistOutline || undefined,
            project_id: currentProjectId ?? undefined,
          }),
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
      setGeoResult(null)
      setFragments(null)
      setFragNotice(null)
      setError(null)
      try {
        const data = await api<ArticleResult>("/api/articles", {
          method: "POST",
          body: JSON.stringify({
            keyword: keyword.trim(),
            outline: editableOutline,
            with_rag: withRag,
            project_id: currentProjectId ?? outlineSource?.projectId,
            staged: true,
          }),
        })
        setArticle(data.article)
        setAudit(data.seo)
        setFragments(data.fragments && data.fragments.length > 0 ? data.fragments : null)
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

    async function handleRegenerateStage(keyToRun: string) {
      if (!article || !editableOutline || !fragments || regenKey) return
      const f = fragments.find((x) => x.key === keyToRun)
      if (!f) return
      setRegenKey(keyToRun)
      setFragNotice(null)
      const label = f.heading || STAGE_LABELS[f.kind] || f.key
      try {
        const data = await api<{
          html: string
          status: string
          retries: number
          error?: string | null
          model?: string | null
          provider?: string | null
        }>("/api/articles/regenerate-stage", {
          method: "POST",
          body: JSON.stringify({
            keyword: keyword.trim(),
            outline: editableOutline,
            stage_key: keyToRun,
            with_rag: withRag,
            project_id: currentProjectId ?? outlineSource?.projectId,
            // 带 article_id 后端才能把这次重写记到具体文章上(PRD 2.2 人工修改比例埋点)
            article_id: article.id,
          }),
        })
        if (data.status !== "ok" || !data.html) {
          setFragNotice(`「${label}」重新生成失败:${data.error ?? "请重试"}(已保留原段落)`)
          return
        }
        const next = fragments.map((x) =>
          x.key === keyToRun ? { ...x, html: data.html, status: "ok" as const, retries: data.retries ?? 0 } : x,
        )
        setFragments(next)
        const rebuilt = rebuildArticleHtml(editableOutline.title ?? "", next)
        const updated = { ...article, html: rebuilt, model: data.model ?? article.model, provider: data.provider ?? article.provider }
        setArticle(updated)
        if (article.id) {
          await api(`/api/articles/${article.id}`, { method: "PATCH", body: JSON.stringify({ content_html: rebuilt }) })
        }
        setFragNotice(`已重新生成「${label}」并同步草稿正文`)
      } catch (e) {
        setFragNotice(e instanceof Error ? e.message : String(e))
      } finally {
        setRegenKey(null)
      }
    }

    async function handleCompare() {
        if (!editableOutline || comparing) return
        const a = parseModel(modelA)
        const b = parseModel(modelB)
        if (!a || !b) return
        setComparing(true)
        setCompareResult(null)
        setPreviewIndex(null)
        setError(null)
        try {
          const data = await api<CompareResult>("/api/articles/compare", {
            method: "POST",
            body: JSON.stringify({
              keyword: keyword.trim(),
              outline: editableOutline,
              with_rag: withRag,
              project_id: currentProjectId ?? outlineSource?.projectId,
              models: [a, b],
            }),
          })
          setCompareResult(data)
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        } finally {
          setComparing(false)
        }
    }

    async function handlePick(c: CompareCandidate) {
        if (!editableOutline || pickLoading) return
        setPickLoading(true)
        setError(null)
        try {
          const data = await api<ArticleResult>("/api/articles/pick", {
            method: "POST",
            body: JSON.stringify({
              keyword: keyword.trim(),
              outline: editableOutline,
              project_id: currentProjectId ?? outlineSource?.projectId,
              provider: c.provider,
              model: c.model,
              html: c.html,
              seo: c.seo,
            }),
          })
          setArticle({ ...data.article, latencyMs: c.latencyMs })
          setGeoResult(null)
          setAudit(data.seo)
          setFragments(null)
          setFragNotice(null)
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        } finally {
          setPickLoading(false)
        }
    }

    async function handleRewrite() {
        if (!article || rewriteLoading) return
        setRewriteLoading(true)
        setRewriteResult(null)
        setError(null)
        try {
          const data = await api<RewriteResult>("/api/audits/rewrite", {
            method: "POST",
            body: JSON.stringify({
              html: article.html,
              url: undefined,
              keyword: keyword.trim() || undefined,
              project_id: currentProjectId ?? outlineSource?.projectId,
            }),
          })
          setRewriteResult(data)
        } catch (e) {
          setError(e instanceof Error ? e.message : String(e))
        } finally {
          setRewriteLoading(false)
        }
    }

    function applyToOutline(s: RewriteSuggestion) {
        if (s.category === "title") updateOutline({ title: s.recommendation })
        else if (s.category === "meta") updateOutline({ meta_description: s.recommendation })
    }

    function copySuggestion(index: number, text: string) {
        navigator.clipboard?.writeText(text).catch(() => {})
        setRewriteCopiedIndex(index)
        setTimeout(() => setRewriteCopiedIndex(null), 1500)
    }

    async function handleGeoEnhance() {
          if (!article || geoEnhancing) return
          setGeoEnhancing(true)
          setGeoResult(null)
          setError(null)
          try {
            const data = await api<GeoEnhanceResult>("/api/articles/geo-enhance", {
              method: "POST",
              body: JSON.stringify({
                html: article.html,
                keyword: keyword.trim() || undefined,
                provider: article?.provider || undefined,
                model: article?.model || undefined,
                project_id: currentProjectId ?? outlineSource?.projectId,
              }),
            })
            setGeoResult(data)
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
          } finally {
            setGeoEnhancing(false)
          }
      }

      async function handleSaveEnhanced() {
          if (!geoResult || !editableOutline || savingEnhanced) return
          setSavingEnhanced(true)
          setError(null)
          try {
            const data = await api<ArticleResult>("/api/articles/pick", {
              method: "POST",
              body: JSON.stringify({
                keyword: keyword.trim(),
                outline: editableOutline,
                project_id: currentProjectId ?? outlineSource?.projectId,
                provider: article?.provider ?? geoResult.provider,
                model: article?.model ?? geoResult.model,
                html: geoResult.html,
                seo: geoResult.auditAfter ?? undefined,
              }),
            })
            setArticle({ ...data.article, latencyMs: geoResult.latencyMs })
            setAudit(data.seo)
            setGeoResult(null)
            setShowEnhancedPreview(false)
            setFragments(null)
            setFragNotice(null)
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
          } finally {
            setSavingEnhanced(false)
          }
      }

      async function loadRagSources() {
          try {
            const data = await api<{ projectId: number; totalChunks: number; sources: RagSource[] }>(
              `/api/articles/rag/list${currentProjectId ? `?project_id=${currentProjectId}` : ""}`,
            )
            setRagSources(data.sources)
          } catch {
            setRagSources([])
          }
      }

      async function handleRagIndex() {
          const urls = ragUrls.split("\n").map((s) => s.trim()).filter(Boolean)
          if (urls.length === 0 || ragIndexing) return
          setRagIndexing(true)
          setRagMessage(null)
          try {
            const data = await api<RagIndexResult>("/api/articles/rag/index", {
              method: "POST",
              body: JSON.stringify({
                urls,
                project_id: currentProjectId ?? outlineSource?.projectId,
              }),
            })
            const failedTxt = data.failed.length > 0 ? `;失败:${data.failed.map((f) => f.url).join(", ")}` : ""
            setRagMessage(`已入库 ${data.indexedUrls}/${data.urls} 个 URL,共 ${data.chunks} 个分块${failedTxt}`)
            setRagUrls("")
            await loadRagSources()
          } catch (e) {
            setRagMessage(e instanceof Error ? e.message : String(e))
          } finally {
            setRagIndexing(false)
          }
      }

      async function handleRagIndexText() {
          const name = ragTextName.trim()
          const body = ragText.trim()
          if (!name || body.length < 20 || ragIndexingText) return
          setRagIndexingText(true)
          setRagMessage(null)
          try {
            const data = await api<RagIndexTextResult>("/api/articles/rag/index-text", {
              method: "POST",
              body: JSON.stringify({
                source_name: name,
                text: body,
                project_id: currentProjectId ?? outlineSource?.projectId,
              }),
            })
            const failedTxt = data.failed.length > 0 ? `;失败:${data.failed.map((f) => f.error).join(", ")}` : ""
            setRagMessage(`文本素材「${data.sourceName}」已入库,共 ${data.chunks} 个分块${failedTxt}`)
            setRagTextName("")
            setRagText("")
            await loadRagSources()
          } catch (e) {
            setRagMessage(e instanceof Error ? e.message : String(e))
          } finally {
            setRagIndexingText(false)
          }
      }

      async function handleRagDeleteSource(sourceUrl: string) {
          if (ragDeletingUrl) return
          const src = ragSources.find((x) => x.source_url === sourceUrl)
          if (!window.confirm(`删除素材源「${sourceUrl}」及其 ${src?.chunk_count ?? 0} 个分块?此操作不可恢复`)) return
          setRagDeletingUrl(sourceUrl)
          setRagMessage(null)
          try {
            await api(`/api/articles/rag/delete-source`, {
              method: "POST",
              body: JSON.stringify({
                source_url: sourceUrl,
                project_id: currentProjectId ?? outlineSource?.projectId,
              }),
            })
            setRagMessage(`已删除素材源 ${sourceUrl}`)
            await loadRagSources()
          } catch (e) {
            setRagMessage(e instanceof Error ? e.message : String(e))
          } finally {
            setRagDeletingUrl(null)
          }
      }

      async function handleRagClear() {
          if (ragClearing || ragSources.length === 0) return
          const total = ragSources.reduce((n, s) => n + s.chunk_count, 0)
          if (!window.confirm(`清空当前项目全部 RAG 素材?共 ${total} 个分块,不可恢复`)) return
          setRagClearing(true)
          setRagMessage(null)
          try {
            await api(`/api/articles/rag/clear`, {
              method: "POST",
              body: JSON.stringify({
                project_id: currentProjectId ?? outlineSource?.projectId,
              }),
            })
            setRagMessage(`已清空 ${total} 个分块`)
            setRagSources([])
          } catch (e) {
            setRagMessage(e instanceof Error ? e.message : String(e))
          } finally {
            setRagClearing(false)
          }
      }

      useEffect(() => {
          loadRagSources()
          // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [currentProjectId])

    /**
     * 大纲已落库为待确认文章时,本页就不再提供「生成正文」——那条路径会另建一篇,
     * 与刚落库的那篇重复。正文必须在文章库确认大纲之后就着同一篇生成。
     */
    const persistedArticleId =
      outlineSource?.status === "outline_review" ? outlineSource.articleId ?? null : null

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
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={persistOutline}
                  onChange={(e) => setPersistOutline(e.target.checked)}
                  disabled={outlineLoading}
                />
                落库并人工确认大纲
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

         <Card>
            <CardHeader>
              <CardTitle>RAG 素材管理</CardTitle>
              <CardDescription>
                录入网页 URL 或文本素材,勾选上方「参考 RAG 素材」后,生成大纲/正文/对比/逐段重生成都会先检索这些素材并注入参考资料
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <textarea
                value={ragUrls}
                onChange={(e) => setRagUrls(e.target.value)}
                placeholder={"https://example.com/article-a\nhttps://example.com/article-b"}
                rows={3}
                className="w-full rounded-md border bg-background px-3 py-2 text-sm"
              />
              <div className="flex items-center gap-2">
                <Button onClick={handleRagIndex} disabled={ragIndexing}>
                  {ragIndexing ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Plus className="mr-1 size-4" />}
                  {ragIndexing ? "入库中…" : "入库索引"}
                </Button>
                <Button variant="outline" size="sm" onClick={loadRagSources}>
                  刷新
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:border-red-200 hover:bg-red-50"
                  onClick={handleRagClear}
                  disabled={ragClearing || ragSources.length === 0}
                >
                  {ragClearing ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Trash2 className="mr-1 size-3.5" />}
                  清空全部
                </Button>
                <span className="text-xs text-muted-foreground">
                  共 {ragSources.reduce((n, s) => n + s.chunk_count, 0)} 个分块
                </span>
              </div>
              <div className="rounded-md border bg-muted/40 p-3 space-y-2">
                <p className="text-xs text-muted-foreground">
                  或粘贴文本素材(整段说明/笔记),适合无法抓取的页面 —— 需填来源名,会以「来源名: 片段」作为参考资料引用
                </p>
                <div className="flex gap-2">
                  <Input
                    value={ragTextName}
                    onChange={(e) => setRagTextName(e.target.value)}
                    placeholder="来源名,如：产品官方规格说明"
                    className="max-w-xs"
                  />
                  <Button
                    onClick={handleRagIndexText}
                    disabled={ragIndexingText || !ragTextName.trim() || ragText.trim().length < 20}
                    variant="secondary"
                    size="sm"
                  >
                    {ragIndexingText ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Plus className="mr-1 size-4" />}
                    {ragIndexingText ? "入库中…" : "入库文本"}
                  </Button>
                </div>
                <textarea
                  value={ragText}
                  onChange={(e) => setRagText(e.target.value)}
                  placeholder={"粘贴需要引用的文本内容(至少 20 字)…"}
                  rows={2}
                  className="w-full rounded-md border bg-background px-3 py-2 text-sm"
                />
              </div>
              {ragMessage && <p className="text-xs text-[#7E67F6]">{ragMessage}</p>}
              {ragSources.length > 0 && (
                <ul className="space-y-1.5">
                  {ragSources.map((s) => (
                    <li key={s.source_url} className="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5 text-xs">
                      <span className="truncate text-slate-600" title={s.source_url}>{s.source_url}</span>
                      <span className="flex shrink-0 items-center gap-1">
                        <span className="rounded-md bg-[#7E67F6]/10 px-1.5 py-0.5 font-semibold text-[#7E67F6]">
                          {s.chunk_count} 块
                        </span>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="text-slate-400 hover:bg-red-50 hover:text-red-600"
                          title={`删除素材源 ${s.source_url}`}
                          disabled={ragClearing || ragDeletingUrl !== null}
                          onClick={() => handleRagDeleteSource(s.source_url)}
                        >
                          {ragDeletingUrl === s.source_url ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="size-3.5" />
                          )}
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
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

              {persistedArticleId ? (
                <div className="rounded-md bg-[#7E67F6]/5 p-3 text-sm ring-1 ring-[#7E67F6]/20">
                  <p className="text-slate-700">
                    大纲已落库为待确认文章{" "}
                    <span className="font-mono font-medium">#{persistedArticleId}</span>
                    ,正文要等人工确认之后生成。
                  </p>
                  <Link
                    to="/library"
                    className="mt-1.5 inline-flex items-center gap-1 text-[13px] font-medium text-[#7E67F6] hover:underline"
                  >
                    去文章库确认大纲并生成正文 <ArrowRight className="size-3.5" />
                  </Link>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    onClick={asyncArticle ? handleArticleAsync : handleArticle}
                    disabled={articleLoading || asyncBusy("article")}
                  >
                    {articleLoading ? (
                      <Loader2 className="mr-1 size-4 animate-spin" />
                    ) : (
                      <Check className="mr-1 size-4" />
                    )}
                    {articleLoading ? "写作中…" : asyncArticle ? "交给后台生成" : "确认大纲并生成正文"}
                  </Button>
                  <label className="flex items-center gap-1.5 text-xs text-slate-500">
                    <input
                      type="checkbox"
                      className="size-3.5"
                      checked={asyncArticle}
                      onChange={(e) => setAsyncArticle(e.target.checked)}
                    />
                    后台执行(不阻塞页面,可关掉页面稍后到任务中心看进度)
                  </label>
                </div>
              )}

              {asyncTask?.kind === "article" && (
                <div className="mt-3">
                  <AsyncTaskPanel task={asyncTask} doneHint="已完成,请到「文章库」查看" />
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {editableOutline && (
            <Card>
              <CardHeader>
                <CardTitle>2.5 多模型对比生成</CardTitle>
                <CardDescription>
                  用两个已启用的聊天模型生成同一篇正文,分别跑 SEO + GEO 自检后并排对比,选最优版本入库
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {chatModels.length < 2 ? (
                  <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200/70">
                    至少需要在「模型配置中心」启用 2 个聊天模型才能对比生成。
                  </p>
                ) : (
                  <>
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="text-sm">
                        <span className="text-xs text-muted-foreground uppercase">模型 A</span>
                        <select
                          value={modelA}
                          onChange={(e) => setModelA(e.target.value)}
                          className="mt-1 min-w-56 rounded-md border bg-background px-3 py-2 text-sm"
                          disabled={comparing}
                        >
                          {chatModels.map((m) => (
                            <option key={m.id} value={`${m.provider}::${m.modelName}`}>
                              {m.provider}/{m.modelName}
                            </option>
                          ))}
                        </select>
                      </label>
                      <span className="pb-2 text-sm text-slate-400">vs</span>
                      <label className="text-sm">
                        <span className="text-xs text-muted-foreground uppercase">模型 B</span>
                        <select
                          value={modelB}
                          onChange={(e) => setModelB(e.target.value)}
                          className="mt-1 min-w-56 rounded-md border bg-background px-3 py-2 text-sm"
                          disabled={comparing}
                        >
                          {chatModels.map((m) => (
                            <option key={m.id} value={`${m.provider}::${m.modelName}`}>
                              {m.provider}/{m.modelName}
                            </option>
                          ))}
                        </select>
                      </label>
                      <Button
                        onClick={asyncCompare ? handleCompareAsync : handleCompare}
                        disabled={comparing || asyncBusy("compare") || !modelA || !modelB || modelA === modelB}
                      >
                        {comparing ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Scale className="mr-1 size-4" />}
                        {comparing ? "对比生成中…" : asyncCompare ? "交给后台对比" : "对比生成"}
                      </Button>
                      <label className="flex items-center gap-1.5 pb-2 text-xs text-slate-500">
                        <input
                          type="checkbox"
                          className="size-3.5"
                          checked={asyncCompare}
                          onChange={(e) => setAsyncCompare(e.target.checked)}
                        />
                        后台执行(两个模型顺序跑,可关页面稍后回来)
                      </label>
                    </div>

                    {asyncTask?.kind === "compare" && (
                      <AsyncTaskPanel task={asyncTask} doneHint="已完成,结果已回填下方" />
                    )}

                    {compareResult && (
                      <>
                        <div className="grid gap-4 lg:grid-cols-2">
                          {compareResult.results.map((c, i) => {
                            const best = i === compareResult.bestIndex
                            const picked = article?.provider === c.provider && article?.model === c.model
                            return (
                              <div
                                key={`${c.provider}-${c.model}`}
                                className={cn("rounded-md border p-4 space-y-3", best && "ring-2 ring-[#7E67F6]/30")}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="rounded-md bg-[#7E67F6]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#7E67F6]">
                                      {c.provider}
                                    </span>
                                    <span className="text-sm font-semibold">{c.model}</span>
                                    {best && !c.error && (
                                      <span className="rounded-md bg-green-100 px-1.5 py-0.5 text-[11px] font-medium text-green-700">
                                        推荐
                                      </span>
                                    )}
                                    {picked && (
                                      <span className="rounded-md bg-[#7E67F6]/10 px-1.5 py-0.5 text-[11px] font-medium text-[#7E67F6]">
                                        已采用
                                      </span>
                                    )}
                                  </div>
                                  {!c.error && <span className="text-xs text-slate-400">{c.latencyMs}ms</span>}
                                </div>

                                {c.error ? (
                                  <p className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700 ring-1 ring-red-200/70">{c.error}</p>
                                ) : (
                                  <>
                                    <div className="grid grid-cols-3 gap-2 text-center">
                                      <div>
                                        <p className={cn("text-2xl font-bold", scoreColor(c.seo.score))}>{c.seo.score}</p>
                                        <p className="text-[11px] text-slate-400">SEO</p>
                                      </div>
                                      <div>
                                        <p className={cn("text-2xl font-bold", scoreColor(c.seo.geo.score))}>{c.seo.geo.score}</p>
                                        <p className="text-[11px] text-slate-400">GEO</p>
                                      </div>
                                      <div>
                                        <p className="text-2xl font-bold text-slate-900">{wordCount(c.html)}</p>
                                        <p className="text-[11px] text-slate-400">词数</p>
                                      </div>
                                    </div>

                                    {c.seo.geo.checks.length > 0 && (
                                      <ul className="space-y-1">
                                        {c.seo.geo.checks.map((ch) => (
                                          <li key={ch.label} className="flex items-center gap-1.5 text-xs text-slate-600">
                                            {ch.ok ? (
                                              <Check className="size-3 shrink-0 text-green-600" />
                                            ) : (
                                              <X className="size-3 shrink-0 text-red-500" />
                                            )}
                                            {GEO_LABELS[ch.label] ?? ch.label}
                                          </li>
                                        ))}
                                      </ul>
                                    )}

                                    <div className="flex gap-2">
                                      <Button size="sm" variant="outline" onClick={() => setPreviewIndex(i)}>
                                        预览
                                      </Button>
                                      <Button size="sm" onClick={() => handlePick(c)} disabled={pickLoading || picked}>
                                        {pickLoading ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Check className="mr-1 size-3.5" />}
                                        {picked ? "已采用" : "采用此版本"}
                                      </Button>
                                    </div>
                                  </>
                                )}
                              </div>
                            )
                          })}
                        </div>

                        {previewIndex != null && compareResult.results[previewIndex] && !compareResult.results[previewIndex].error && (
                          <div className="rounded-md border bg-muted/30 p-4">
                            <p className="mb-2 text-xs text-slate-400">
                              预览：{compareResult.results[previewIndex].provider}/{compareResult.results[previewIndex].model}
                            </p>
                            <iframe
                              title="对比预览"
                              sandbox=""
                              srcDoc={compareResult.results[previewIndex].html}
                              className="w-full min-h-[420px] rounded bg-white"
                            />
                          </div>
                        )}
                      </>
                    )}
                  </>
                )}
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
              <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="sm" onClick={copyHtml}>
                    {copied ? "已复制" : "复制 HTML"}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={asyncGeo ? handleGeoEnhanceAsync : handleGeoEnhance}
                    disabled={geoEnhancing || asyncBusy("geo")}
                  >
                    {geoEnhancing ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Sparkles className="mr-1 size-3.5" />}
                    {geoEnhancing ? "增强中…" : asyncGeo ? "交给后台增强" : "GEO 增强"}
                  </Button>
                  <label className="flex items-center gap-1.5 text-xs text-slate-500">
                    <input
                      type="checkbox"
                      className="size-3.5"
                      checked={asyncGeo}
                      onChange={(e) => setAsyncGeo(e.target.checked)}
                    />
                    后台执行(可关掉页面稍后到任务中心看进度)
                  </label>
                </div>

              {asyncTask?.kind === "geo" && (
                <AsyncTaskPanel task={asyncTask} doneHint="已完成,增强结果已回填下方" />
              )}
              <div className="rounded-md border bg-muted/30 p-4">
                <iframe
                  title="文章预览"
                  sandbox=""
                  srcDoc={article.html}
                  className="w-full min-h-[420px] bg-white rounded"
                />
              </div>

              {fragments && fragments.length > 0 && !geoResult && (
                <div className="rounded-md border p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="flex items-center gap-1 text-sm font-medium text-slate-900">
                      <RefreshCw className="size-4 text-[#7E67F6]" /> 分阶段写作明细
                    </p>
                    <span className="text-xs text-slate-400">每段独立生成,失败不影响整篇,可单独重新生成</span>
                  </div>

                  {fragNotice && (
                    <p
                      className={cn(
                        "rounded-md px-3 py-2 text-xs ring-1",
                        fragNotice.includes("失败") || fragNotice.includes("Error") || fragNotice.includes("错误")
                          ? "bg-amber-50 text-amber-800 ring-amber-200/70"
                          : "bg-green-50 text-green-700 ring-green-200/70",
                      )}
                    >
                      {fragNotice}
                    </p>
                  )}

                  <ul className="space-y-1.5">
                    {fragments.map((f) => {
                      const label = f.heading || STAGE_LABELS[f.kind] || f.key
                      return (
                        <li key={f.key} className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm">
                          <span className="flex-1 min-w-0 truncate" title={label}>
                            {label}
                          </span>
                          {f.status === "degraded" && (
                            <span className="rounded-md bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-600">生成失败</span>
                          )}
                          {f.retries > 0 && (
                            <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">
                              重试×{f.retries}
                            </span>
                          )}
                          <span className="text-xs text-slate-400">{f.latency_ms ?? 0}ms</span>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => handleRegenerateStage(f.key)}
                            disabled={regenKey !== null}
                          >
                            {regenKey === f.key ? (
                              <Loader2 className="mr-1 size-3 animate-spin" />
                            ) : (
                              <RefreshCw className="mr-1 size-3" />
                            )}
                            {regenKey === f.key ? "生成中…" : "重新生成"}
                          </Button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )}
              {geoResult && (
                  <div className="rounded-md border border-[#7E67F6]/30 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex items-center gap-1 text-sm font-medium text-slate-900">
                        <Sparkles className="size-4 text-[#7E67F6]" /> GEO 结构增强
                      </p>
                      <span className="text-xs text-slate-400">
                        {geoResult.provider}/{geoResult.model} · {geoResult.latencyMs}ms
                      </span>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="text-xs text-slate-400">GEO 评分</span>
                      <span className={cn("text-3xl font-bold", scoreColor(geoResult.geoBefore?.score ?? 0))}>
                        {geoResult.geoBefore?.score ?? "—"}
                      </span>
                      <ArrowRight className="size-4 text-slate-400" />
                      <span className={cn("text-3xl font-bold", scoreColor(geoResult.geoAfter?.score ?? 0))}>
                        {geoResult.geoAfter?.score ?? "—"}
                      </span>
                      {geoResult.geoBefore && geoResult.geoAfter && geoResult.geoAfter.score > geoResult.geoBefore.score && (
                        <span className="rounded-md bg-green-100 px-1.5 py-0.5 text-[11px] font-medium text-green-700">
                          +{geoResult.geoAfter.score - geoResult.geoBefore.score}
                        </span>
                      )}
                    </div>

                    {geoResult.geoAfter && geoResult.geoAfter.checks.length > 0 && (
                      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                        {geoResult.geoAfter.checks.map((ch) => (
                          <li key={ch.label} className="flex items-center gap-1.5 text-xs text-slate-600">
                            {ch.ok ? <Check className="size-3 shrink-0 text-green-600" /> : <X className="size-3 shrink-0 text-red-500" />}
                            {GEO_LABELS[ch.label] ?? ch.label}
                          </li>
                        ))}
                      </ul>
                    )}

                    {geoResult.changes.length > 0 && (
                      <ul className="space-y-1">
                        {geoResult.changes.map((c, i) => (
                          <li key={i} className="flex items-center gap-1.5 text-xs text-slate-600">
                            <Check className="size-3 shrink-0 text-green-600" />
                            {GEO_LABELS[c.type] ?? c.type}: {c.detail}
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className="flex flex-wrap gap-2">
                      <Button size="sm" onClick={handleSaveEnhanced} disabled={savingEnhanced}>
                        {savingEnhanced ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Check className="mr-1 size-3.5" />}
                        {savingEnhanced ? "保存中…" : "保存增强版为草稿"}
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setShowEnhancedPreview((v) => !v)}>
                        {showEnhancedPreview ? "收起预览" : "预览增强版"}
                      </Button>
                    </div>

                    {showEnhancedPreview && (
                      <iframe
                        title="增强版预览"
                        sandbox=""
                        srcDoc={geoResult.html}
                        className="w-full min-h-[420px] rounded bg-white"
                      />
                    )}
                  </div>
                )}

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

                   {audit.geo && audit.geo.score != null && (
                      <div className="flex items-center gap-3">
                        <span className={cn("text-3xl font-bold", scoreColor(audit.geo.score))}>{audit.geo.score}</span>
                        <div>
                          <p className="flex items-center gap-1 text-sm font-medium text-slate-900">
                            <Sparkles className="size-4 text-[#7E67F6]" /> GEO 友好度
                          </p>
                          <p className="text-xs text-slate-500">
                            {audit.geo.score >= 80 ? "优秀" : audit.geo.score >= 60 ? "待优化" : "需修复"}
                          </p>
                        </div>
                      </div>
                    )}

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

                  <div className="border-t pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-medium text-slate-900">AI 改写建议</p>
                      <Button variant="outline" size="sm" onClick={handleRewrite} disabled={rewriteLoading}>
                        {rewriteLoading ? (
                          <Loader2 className="mr-1 size-3.5 animate-spin" />
                        ) : (
                          <Wand2 className="mr-1 size-3.5" />
                        )}
                        {rewriteLoading ? "生成中…" : "基于规则+模型生成改写建议"}
                      </Button>
                    </div>

                    {rewriteResult?.modelError && (
                      <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 ring-1 ring-amber-200/70">
                        模型生成失败:{rewriteResult.modelError}(本次仅展示规则建议)
                      </p>
                    )}

                    {rewriteResult && rewriteResult.suggestions.length === 0 && !rewriteResult.modelError && (
                      <p className="mt-2 text-xs text-slate-500">未生成改写建议</p>
                    )}

                    {rewriteResult && rewriteResult.suggestions.length > 0 && (
                      <ul className="mt-2 space-y-2">
                        {rewriteResult.suggestions.map((s, i) => (
                          <li key={i} className="rounded-md border p-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="rounded-md bg-[#7E67F6]/10 px-1.5 py-0.5 text-[11px] font-semibold text-[#7E67F6]">
                                {REWRITE_CATEGORY_LABELS[s.category] ?? s.category}
                              </span>
                              {s.target && <span className="text-xs text-slate-400">{s.target}</span>}
                              <div className="ml-auto flex items-center gap-1.5">
                                {(s.category === "title" || s.category === "meta") && (
                                  <Button size="sm" variant="outline" onClick={() => applyToOutline(s)}>
                                    应用到大纲
                                  </Button>
                                )}
                                <Button size="sm" variant="outline" onClick={() => copySuggestion(i, s.recommendation)}>
                                  {rewriteCopiedIndex === i ? "已复制" : "复制"}
                                </Button>
                              </div>
                            </div>
                            {s.issue && <p className="mt-1 text-xs text-slate-500">问题:{s.issue}</p>}
                            {s.current && (
                              <p className="mt-1 text-xs text-slate-400 line-through decoration-red-300">当前:{s.current}</p>
                            )}
                            <p className="mt-1.5 rounded bg-muted px-2 py-1.5 text-sm font-medium text-slate-800 whitespace-pre-wrap">
                              {s.recommendation}
                            </p>
                            {s.reason && <p className="mt-1 text-xs text-slate-500">原因:{s.reason}</p>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    )
  }