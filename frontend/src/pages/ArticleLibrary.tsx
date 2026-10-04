import { useCallback, useEffect, useState } from "react"
  import { Button } from "@/components/ui/button"
  import { Input } from "@/components/ui/input"
  import { Card, CardContent } from "@/components/ui/card"
  import {
    Check,
    Eye,
    ListTree,
    Loader2,
    Pencil,
    RefreshCw,
    Rocket,
    RotateCcw,
    Send,
    Trash2,
    Undo2,
    Wand2,
    X,
  } from "lucide-react"
  import { cn } from "@/lib/utils"
  import { api } from "@/lib/api"
  import { AI_DISCLOSURE_LABELS, AI_DISCLOSURE_OPTIONS, DEFAULT_AI_DISCLOSURE, isLowConfidence, type TrustReason } from "@/lib/ai-disclosure"
  import { useProject } from "@/lib/project"

  interface ArticleRow {
    id: number
    title: string | null
    status: string
    seoScore: number | null
    modelName: string | null
    modelProvider: string | null
    contentHtml: string | null
    /** 大纲(PRD 7.4):outline_review 的文章只有大纲、还没有正文 */
    outlineJson: Record<string, unknown> | null
    reviewNotes: string | null
    reviewedAt: string | null
    publishedAt: string | null
    publishedUrl: string | null
    createdAt: string
    // 可信度与 AI 合规标记(PRD 8.1 / PRD 11)
    aiGenerated: boolean
    confidence: number | null
    confidenceReasons: TrustReason[] | null
    confidenceAdjustedAt: string | null
    confidenceAdjustedBy: string | null
    aiDisclosure: string | null
    aiMarkedAt: string | null
    project?: { id: number; name: string } | null
    keyword?: { id: number; keyword: string } | null
  }

  const STATUS_META: Record<string, { label: string; badge: string; dot: string }> = {
    outline_review: { label: "待确认大纲", badge: "bg-[#7E67F6]/10 text-[#7E67F6]", dot: "bg-[#7E67F6]" },
    draft:     { label: "草稿",   badge: "bg-slate-100 text-slate-600", dot: "bg-slate-400" },
    in_review: { label: "待审核", badge: "bg-amber-100 text-amber-700", dot: "bg-amber-500" },
    approved:  { label: "已通过", badge: "bg-blue-100 text-blue-700",   dot: "bg-blue-500" },
    rejected:  { label: "已驳回", badge: "bg-red-100 text-red-700",     dot: "bg-red-500" },
    published: { label: "已发布", badge: "bg-green-100 text-green-700", dot: "bg-green-500" },
  }

  const FILTERS = [
    { value: "all", label: "全部" },
    { value: "outline_review", label: "待确认大纲" },
    { value: "draft", label: "草稿" },
    { value: "in_review", label: "待审核" },
    { value: "approved", label: "已通过" },
    { value: "published", label: "已发布" },
    { value: "rejected", label: "已驳回" },
  ]

  /**
   * 可回退的状态 —— 与后端 ROLLBACK_TARGET 一致:
   * draft/rejected/in_review -> outline_review,approved -> in_review。
   * published 没有上一节点,后端会返回 400,所以这里干脆不给按钮。
   */
  const ROLLBACKABLE_STATUSES = ["draft", "rejected", "in_review", "approved"]

  /** 允许在大纲节点重做的状态(与后端 OUTLINE_EDITABLE 一致) */
  const OUTLINE_EDITABLE_STATUSES = ["outline_review", "draft", "rejected"]

  const OUTLINE_SECTION_LABELS: Record<string, string> = {
    h1: "H1",
    h2: "H2",
    h3: "H3",
    intro: "引言",
    conclusion: "结论",
    faq: "FAQ",
    section: "小节",
  }

  interface OutlineSection {
    type: string
    text: string
    suggestions: string | null
  }

  interface OutlineView {
    title: string | null
    metaDescription: string | null
    sections: OutlineSection[]
  }

  /** 重做大纲接口的返回(后端 regenerateOutlineForArticle) */
  interface RegenerateOutlineResult {
    articleId: number
    taskId: number
    outline: Record<string, unknown>
    model: string | null
    provider: string | null
    ragChunks: number
  }

  /**
   * 大纲是模型的产物,字段缺失或类型漂移都可能发生。
   * 这里只做防御性读取:读不到就当作空,绝不补造内容。
   */
  function readOutline(raw: Record<string, unknown> | null | undefined): OutlineView {
    const src = raw ?? {}
    const rawSections = Array.isArray(src.sections) ? src.sections : []
    const sections: OutlineSection[] = []
    for (const item of rawSections) {
      if (!item || typeof item !== "object") continue
      const s = item as Record<string, unknown>
      const text = typeof s.text === "string" ? s.text : ""
      if (!text) continue
      sections.push({
        type: typeof s.type === "string" ? s.type : "section",
        text,
        suggestions: typeof s.suggestions === "string" ? s.suggestions : null,
      })
    }
    return {
      title: typeof src.title === "string" ? src.title : null,
      metaDescription: typeof src.meta_description === "string" ? src.meta_description : null,
      sections,
    }
  }

  function scoreColor(score: number) {
    if (score >= 80) return "text-green-600"
    if (score >= 60) return "text-amber-600"
    return "text-red-600"
  }

  function fmtDate(s?: string | null) {
    if (!s) return "—"
    try {
      return new Date(s).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })
    } catch {
      return "—"
    }
  }

  /** CMS 站点(来自 /api/cms/sites;凭证只回传 hasSecret,不回传密钥) */
  interface CmsSiteRow {
    id: number
    name: string
    kind: string
    baseUrl: string | null
    hasSecret: boolean
    defaultStatus: string
    /** 该站点的 AI 披露策略,作为发布表单的默认值 */
    aiDisclosure: string
    isActive: boolean
  }

  interface PublishRecordRow {
    id: number
    siteId: number | null
    siteKind: string
    remoteId: string | null
    remoteUrl: string | null
    status: string
    errorMessage: string | null
    /** 本次发布实际注入的披露方式(PRD 11 合规留痕) */
    disclosure: string | null
    durationMs: number | null
    createdAt: string
  }

  /** /api/cms/publish 回执里的分类/标签结果(名称 → 远端词条 id,created=本次在远端新建的) */
  interface PublishTermsResult {
    categories: number[]
    tags: number[]
    items: Array<{ input: string; id: number; name: string; created: boolean }>
    created: string[]
  }

  /** /api/cms/publish 回执里的特色图结果(reused=这张图之前就传过,本次没重复上传) */
  interface PublishFeaturedMediaResult {
    remoteId: string
    url: string | null
    sourceUrl: string
    reused: boolean
  }

  interface PublishResult {
    terms?: PublishTermsResult | null
    featuredMedia?: PublishFeaturedMediaResult | null
  }

  /** 低可信度原因拼成 tooltip 文案 */
  function trustReasonText(reasons: TrustReason[] | null): string {
    if (!reasons || reasons.length === 0) return "无扣分原因"
    return reasons.map((r) => `· ${r.detail}(-${r.penalty})`).join("\n")
  }

  /**
   * 分类/标签是一行"人写的逗号串",中文输入法下打出来的多半是全角逗号,
   * 所以两种都得认。后端按名称匹配、远端缺失即新建,顺手去重能少建几个重复词条。
   */
  function parseTerms(raw: string): string[] {
    const seen = new Set<string>()
    const out: string[] = []
    for (const part of raw.split(/[,，]/)) {
      const name = part.trim()
      if (!name || seen.has(name)) continue
      seen.add(name)
      out.push(name)
    }
    return out
  }

  /**
   * 发布回执压成一行字。说的是「远端实际挂上了什么」而不是「我们请求挂什么」——
   * 用户要核对的是对方站点上的结果,所以新建了几个词也一并说清楚。
   */
  function publishResultText(res: PublishResult): string {
    const attached = (res.terms?.categories.length ?? 0) + (res.terms?.tags.length ?? 0)
    const created = res.terms?.created ?? []
    // 新建名单最多列前 5 个:一次贴几十个新分类时,整行会被名字撑爆
    const createdText =
      created.length > 0
        ? `(新建 ${created.length}:${created.slice(0, 5).join("、")}${created.length > 5 ? " 等" : ""})`
        : ""
    const parts = [attached > 0 ? `已挂分类/标签 ${attached} 个${createdText}` : "未附带分类/标签"]
    if (res.featuredMedia) {
      parts.push(res.featuredMedia.reused ? "特色图已上传(复用已有)" : "特色图已上传")
    }
    return parts.join(",")
  }

  export default function ArticleLibrary() {
    const [articles, setArticles] = useState<ArticleRow[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [filter, setFilter] = useState("all")

    const [selected, setSelected] = useState<ArticleRow | null>(null)
    const [busy, setBusy] = useState(false)
    const [actionError, setActionError] = useState<string | null>(null)
    const [confirming, setConfirming] = useState<string | null>(null) // reject | publish | rollback | null
    const [rejectNote, setRejectNote] = useState("")
    const [rollbackNote, setRollbackNote] = useState("")
    /** 重做大纲的结果(模型/RAG 素材/任务号),只有真的调过接口才会有值 */
    const [outlineNotice, setOutlineNotice] = useState<string | null>(null)
    const [publishUrl, setPublishUrl] = useState("")
    const [editing, setEditing] = useState(false)
    const [editTitle, setEditTitle] = useState("")
    const [editHtml, setEditHtml] = useState("")
    // CMS 发布:选择站点(留空=站内发布) + 推送状态 + 该文章的发布历史
    const [cmsSites, setCmsSites] = useState<CmsSiteRow[]>([])
    const [cmsSiteId, setCmsSiteId] = useState("")
    const [cmsStatus, setCmsStatus] = useState<"draft" | "publish">("publish")
    // AI 披露方式:默认跟随所选站点的策略,发布前可单次覆盖
    const [publishDisclosure, setPublishDisclosure] = useState<string>(DEFAULT_AI_DISCLOSURE)
    // 外部 CMS 发布时可选的归类与封面:分类/标签填名称(远端没有的会被后端自动新建)
    const [publishCategories, setPublishCategories] = useState("")
    const [publishTags, setPublishTags] = useState("")
    const [publishFeaturedImage, setPublishFeaturedImage] = useState("")
    // 发布成功后的远端回执(挂了几个词、远端新建了什么、特色图是否复用);失败仍走 actionError
    const [publishResult, setPublishResult] = useState<string | null>(null)
    const [publishRecords, setPublishRecords] = useState<PublishRecordRow[]>([])
    // 合规复查用:只看低可信度的文章
    const [lowOnly, setLowOnly] = useState(false)
    // 人工修正可信度:目标分 + 必填说明
    const [adjusting, setAdjusting] = useState(false)
    const [adjustScore, setAdjustScore] = useState("")
    const [adjustNote, setAdjustNote] = useState("")
    const [adjustBusy, setAdjustBusy] = useState(false)

    const { currentProjectId } = useProject()

    const load = useCallback(async () => {
      setLoading(true)
      setError(null)
      try {
        const list = await api<ArticleRow[]>(`/api/articles${currentProjectId ? `?project_id=${currentProjectId}` : ""}`)
        setArticles(list)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    }, [currentProjectId])

    useEffect(() => {
      load()
    }, [load])

    // CMS 站点列表(随当前项目变化;无权限时静默为空)
    useEffect(() => {
      if (!currentProjectId) {
        setCmsSites([])
        return
      }
      api<CmsSiteRow[]>(`/api/cms/sites?project_id=${currentProjectId}`)
        .then((rows) => setCmsSites(rows.filter((s) => s.isActive)))
        .catch(() => setCmsSites([]))
    }, [currentProjectId])

    // 当前文章的发布历史(每次发布后重新拉取)
    const loadRecords = useCallback(async () => {
      if (!selected || !currentProjectId) {
        setPublishRecords([])
        return
      }
      try {
        setPublishRecords(await api<PublishRecordRow[]>(`/api/cms/records/article/${selected.id}?project_id=${currentProjectId}`))
      } catch {
        setPublishRecords([])
      }
    }, [selected, currentProjectId])

    useEffect(() => {
      void loadRecords()
    }, [loadRecords])

    const openDetail = (a: ArticleRow) => {
      setSelected(a)
      setEditing(false)
      setConfirming(null)
      setRejectNote("")
      setRollbackNote("")
      setOutlineNotice(null)
      setPublishUrl(a.publishedUrl ?? "")
      setActionError(null)
      setEditTitle(a.title ?? "")
      setEditHtml(a.contentHtml ?? "")
      // 已发布过的文章沿用上次的披露方式,否则回落到全局默认
      setPublishDisclosure(a.aiDisclosure ?? DEFAULT_AI_DISCLOSURE)
      setCmsSiteId("")
      setPublishCategories("")
      setPublishTags("")
      setPublishFeaturedImage("")
      setPublishResult(null)
      setAdjusting(false)
      setAdjustNote("")
      setAdjustScore(a.confidence != null ? String(Number(a.confidence)) : "")
    }

    const closeDetail = () => {
      setSelected(null)
      setEditing(false)
      setConfirming(null)
    }

    /** 动作后重新拉列表,并把抽屉里选中的那篇同步成最新行 */
    const refreshList = useCallback(async () => {
      const list = await api<ArticleRow[]>(`/api/articles${currentProjectId ? `?project_id=${currentProjectId}` : ""}`)
      setArticles(list)
      setSelected((cur) => (cur ? list.find((a) => a.id === cur.id) ?? null : null))
      return list
    }, [currentProjectId])

    const runAction = async (act: () => Promise<unknown>) => {
      setBusy(true)
      setActionError(null)
      try {
        await act()
        await refreshList()
        setConfirming(null)
        setEditing(false)
      } catch (e) {
        setActionError(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    }

    const doSubmit = () => runAction(() => api(`/api/articles/${selected!.id}/submit`, { method: "POST" }))
    const doApprove = () => runAction(() => api(`/api/articles/${selected!.id}/approve`, { method: "POST" }))
    const doReject = () => {
      if (!selected || !rejectNote.trim()) {
        setActionError("请填写驳回原因")
        return
      }
      const id = selected.id
      const note = rejectNote.trim()
      // 大纲节点的驳回与正文驳回是同一套状态机,统一走 /review(action=reject);
      // 正文驳回沿用既有端点,行为不变。
      if (selected.status === "outline_review") {
        runAction(() =>
          api(`/api/articles/${id}/review`, {
            method: "POST",
            body: JSON.stringify({ action: "reject", note }),
          }),
        )
        return
      }
      runAction(() =>
        api(`/api/articles/${id}/reject`, {
          method: "POST",
          body: JSON.stringify({ note }),
        }),
      )
    }

    /** 大纲审核门:确认大纲 -> 放行到 draft,正文才开始生成 */
    const doApproveOutline = () =>
      runAction(() =>
        api(`/api/articles/${selected!.id}/review`, {
          method: "POST",
          body: JSON.stringify({ action: "approve" }),
        }),
      )

    /** 在大纲节点重做大纲(同步接口,模型跑完才返回,期间按钮转圈) */
    const doRegenerateOutline = () => {
      if (!selected) return
      const id = selected.id
      setBusy(true)
      setActionError(null)
      setOutlineNotice(null)
      void (async () => {
        try {
          const res = await api<RegenerateOutlineResult>(`/api/articles/${id}/outline`, {
            method: "POST",
            body: JSON.stringify({ with_rag: true }),
          })
          setOutlineNotice(
            `大纲已重做:${readOutline(res.outline).sections.length} 节 · 模型 ${res.provider ?? "—"}/${res.model ?? "—"} · RAG 素材 ${res.ragChunks} 条(任务 #${res.taskId})`,
          )
          await refreshList()
        } catch (e) {
          setActionError(e instanceof Error ? e.message : String(e))
        } finally {
          setBusy(false)
        }
      })()
    }

    /**
     * 确认大纲之后的下一步(PRD 7.4):就着这一篇生成正文,而不是另建一篇。
     *
     * 走异步通道 —— 本地模型写长文是全链路最慢的一段,同步接口会把请求挂住几分钟。
     * 必须带 project_id:ProjectScopeGuard 靠它判 ACL(普通成员不带会被 403);
     * 后端还会核对文章确实属于该项目,两条一起才挡得住"带着自己项目 id 去写别人文章"。
     */
    const doGenerateBody = () => {
      if (!selected || !selected.outlineJson) return
      const article = selected
      setBusy(true)
      setActionError(null)
      setOutlineNotice(null)
      void (async () => {
        try {
          const res = await api<{ taskId: number }>("/api/articles", {
            method: "POST",
            body: JSON.stringify({
              article_id: article.id,
              keyword: article.keyword?.keyword ?? article.title ?? "",
              outline: article.outlineJson,
              with_rag: true,
              staged: true,
              project_id: currentProjectId ?? article.project?.id ?? undefined,
              async: true,
            }),
          })
          setOutlineNotice(`已提交正文生成任务 #${res.taskId},可在任务中心查看进度`)
          await refreshList()
        } catch (e) {
          setActionError(e instanceof Error ? e.message : String(e))
        } finally {
          setBusy(false)
        }
      })()
    }

    /** 回退到上一节点:note 可选,后端返回 400 时(没有上一节点)直接展示其原因 */
    const doRollback = () => {
      if (!selected) return
      const id = selected.id
      const note = rollbackNote.trim()
      runAction(() =>
        api(`/api/articles/${id}/rollback`, {
          method: "POST",
          body: JSON.stringify(note ? { note } : {}),
        }),
      )
    }
    const doPublish = async () => {
      if (!selected || !currentProjectId) return
      setActionError(null)
      setPublishResult(null)
      try {
        if (cmsSiteId) {
          // 发布到外部 CMS:状态由站点默认值/用户选择决定,草稿不会改本站状态
          const categories = parseTerms(publishCategories)
          const tags = parseTerms(publishTags)
          const featuredImageUrl = publishFeaturedImage.trim()
          // 后端的两个硬限制(每边最多 100 项、每项最长 200 字)先在本地拦一道:
          // 否则要等特色图传完对方站点才被拒,白传一个文件
          if (categories.length > 100 || tags.length > 100) {
            setActionError("分类与标签各最多 100 个,请拆开分次发布")
            return
          }
          if ([...categories, ...tags].some((t) => t.length > 200)) {
            setActionError("单个分类/标签名称最长 200 字,请检查输入")
            return
          }
          const res = await api<PublishResult>("/api/cms/publish", {
            method: "POST",
            body: JSON.stringify({
              project_id: currentProjectId,
              article_id: selected.id,
              site_id: Number(cmsSiteId),
              status: cmsStatus,
              // 站点策略是默认值,这里允许本次发布覆盖(后端会回报实际注入的标记)
              ai_disclosure: publishDisclosure,
              // 分类/标签传的是名称,远端站点上没有的会被后端自动新建
              categories: categories.length > 0 ? categories : undefined,
              tags: tags.length > 0 ? tags : undefined,
              featured_image_url: featuredImageUrl || undefined,
              // 特色图 alt 是图片可访问性与 SEO 质量项,没有更好的来源时用文章标题兜底
              featured_image_alt: featuredImageUrl ? (selected.title ?? undefined) : undefined,
            }),
          })
          setPublishResult(publishResultText(res))
        } else {
          // 站内发布不吃分类/标签与特色图,这三项只在选了外部站点时才发
          await api(`/api/articles/${selected.id}/publish`, {
            method: "POST",
            body: JSON.stringify({ url: publishUrl.trim() || undefined }),
          })
        }
        await load()
        await loadRecords()
        setConfirming(null)
      } catch (e) {
        setActionError(e instanceof Error ? e.message : String(e))
      }
    }
    const doDelete = () => {
      if (!window.confirm("确认删除该文章？此操作不可恢复。")) return
      runAction(() => api(`/api/articles/${selected!.id}`, { method: "DELETE" }))
    }
    const doSaveEdit = () =>
      runAction(() =>
        api(`/api/articles/${selected!.id}`, {
          method: "PATCH",
          body: JSON.stringify({ title: editTitle, content_html: editHtml }),
        }),
      )

    /**
     * 人工修正可信度。审核通过 / 人工改写会自动加分,这里处理「人已经核实过、
     * 分数就该是某个值」的情况 —— 说明是必填的,它就是这次修正的唯一回溯依据。
     */
    const doAdjustConfidence = async () => {
      if (!selected) return
      const target = Number(adjustScore)
      if (!Number.isFinite(target) || target < 0 || target > 100) {
        setActionError("可信度分数需要是 0~100 的整数")
        return
      }
      if (adjustNote.trim().length < 4) {
        setActionError("请填写修正说明(至少 4 个字),用于回溯")
        return
      }
      setAdjustBusy(true)
      setActionError(null)
      try {
        await api(`/api/articles/${selected.id}/confidence`, {
          method: "POST",
          body: JSON.stringify({ confidence: Math.round(target), note: adjustNote.trim() }),
        })
        setAdjusting(false)
        setAdjustNote("")
        await load()
        await runAction(async () => {})
      } catch (e) {
        setActionError(e instanceof Error ? e.message : String(e))
      } finally {
        setAdjustBusy(false)
      }
    }

    const filtered = articles.filter((a) => {
      if (filter !== "all" && a.status !== filter) return false
      if (lowOnly && !isLowConfidence(a.confidence)) return false
      return true
    })

    // 大纲面板:待确认大纲的必须展示;正文还没生成的(例如刚确认完大纲的草稿)也展示
    const selectedOutline = readOutline(selected?.outlineJson)
    const showOutline =
      !!selected &&
      (selected.status === "outline_review" || (selectedOutline.sections.length > 0 && !selected.contentHtml))

    return (
      <div className="space-y-6">
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">文章库</h1>
            <p className="text-muted-foreground mt-1">
              统一管理生成的文章：预览、人工审核（通过/驳回）、发布与编辑，状态全程可追溯
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw className={cn("mr-1 size-3.5", loading && "animate-spin")} /> 刷新
          </Button>
        </div>

        {error && <p className="text-red-600 text-sm">{error}</p>}

        <Card>
          <CardContent className="p-0">
            <div className="flex flex-wrap items-center gap-1.5 px-4 pt-3 pb-2">
              {FILTERS.map((f) => {
                const count =
                  f.value === "all" ? articles.length : articles.filter((a) => a.status === f.value).length
                return (
                  <button
                    key={f.value}
                    onClick={() => setFilter(f.value)}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                      filter === f.value
                        ? "bg-[#7E67F6] text-white"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200",
                    )}
                  >
                    {f.label} {count}
                  </button>
                )
              })}
              <label className="ml-auto flex items-center gap-1.5 text-xs text-slate-500">
                <input
                  type="checkbox"
                  className="size-3.5"
                  checked={lowOnly}
                  onChange={(e) => setLowOnly(e.target.checked)}
                />
                只看低可信度
                {articles.filter((a) => isLowConfidence(a.confidence)).length > 0 && (
                  <span className="rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-600">
                    {articles.filter((a) => isLowConfidence(a.confidence)).length}
                  </span>
                )}
              </label>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y bg-muted/30 text-left text-xs text-slate-500">
                    <th className="px-4 py-2.5 font-medium">标题</th>
                    <th className="px-4 py-2.5 font-medium">状态</th>
                    <th className="px-4 py-2.5 font-medium">SEO 分</th>
                    <th className="px-4 py-2.5 font-medium">模型</th>
                    <th className="px-4 py-2.5 font-medium">创建时间</th>
                    <th className="px-4 py-2.5 text-right font-medium">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((a) => {
                    const meta = STATUS_META[a.status] ?? STATUS_META.draft
                    return (
                      <tr
                        key={a.id}
                        className="border-b hover:bg-muted/20 cursor-pointer"
                        onClick={() => openDetail(a)}
                      >
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{a.title || "(无标题)"}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                            {a.keyword?.keyword && (
                              <span className="text-xs text-slate-400">关键词：{a.keyword.keyword}</span>
                            )}
                            {a.aiGenerated && (
                              <span className="rounded bg-[#7E67F6]/10 px-1.5 py-0.5 text-[11px] font-medium text-[#7E67F6]">
                                AI 生成
                              </span>
                            )}
                            {isLowConfidence(a.confidence) && (
                              <span
                                title={trustReasonText(a.confidenceReasons)}
                                className="cursor-help rounded bg-red-50 px-1.5 py-0.5 text-[11px] font-medium text-red-600"
                              >
                                低可信度 {Number(a.confidence)}
                              </span>
                            )}
                            {a.aiDisclosure && a.aiDisclosure !== "none" && (
                              <span
                                title={`已在发布产物中注入:${AI_DISCLOSURE_LABELS[a.aiDisclosure] ?? a.aiDisclosure}`}
                                className="cursor-help rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700"
                              >
                                已披露
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
                              meta.badge,
                            )}
                          >
                            <span className={cn("size-1.5 rounded-full", meta.dot)} />
                            {meta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {a.seoScore != null ? (
                            <span className={cn("font-semibold", scoreColor(a.seoScore))}>{a.seoScore}</span>
                          ) : (
                            <span className="text-slate-300">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-slate-500">{a.modelName || "—"}</td>
                        <td className="px-4 py-3 text-slate-500">{fmtDate(a.createdAt)}</td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                            {a.status === "outline_review" && (
                              <Button size="sm" variant="outline" onClick={() => openDetail(a)}>
                                <ListTree className="mr-1 size-3.5" /> 查看大纲
                              </Button>
                            )}
                            <Button size="sm" variant="outline" onClick={() => openDetail(a)}>
                              <Eye className="mr-1 size-3.5" /> 预览
                            </Button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                  {filtered.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center text-slate-400">
                        暂无文章，去 Content Studio 生成一篇吧
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        {selected && (
          <div
            className="fixed inset-0 z-50 flex justify-end bg-slate-900/30"
            onClick={closeDetail}
          >
            <div
              className="h-full w-full max-w-3xl overflow-y-auto bg-white shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* 顶栏 */}
              <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b bg-white px-5 py-3">
                {editing ? (
                  <Input
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    className="max-w-xl font-medium"
                  />
                ) : (
                  <div className="flex min-w-0 items-center gap-2">
                    <h2 className="truncate text-lg font-semibold">{selected.title || "(无标题)"}</h2>
                    <span
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
                        (STATUS_META[selected.status] ?? STATUS_META.draft).badge,
                      )}
                    >
                      {(STATUS_META[selected.status] ?? STATUS_META.draft).label}
                    </span>
                  </div>
                )}
                <Button size="icon-sm" variant="ghost" onClick={closeDetail}>
                  <X className="size-4" />
                </Button>
              </div>

              <div className="space-y-4 px-5 py-4">
                {actionError && <p className="text-red-600 text-sm">{actionError}</p>}
                {/* 发布回执放在面板外:发布成功后面板就收起来了,放里面等于看不见 */}
                {publishResult && (
                  <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-700 ring-1 ring-emerald-100">
                    {publishResult}
                  </p>
                )}

                {/* 元信息 */}
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-lg bg-muted/30 p-3 text-sm md:grid-cols-3">
                  <div>
                    <p className="text-xs text-slate-400">项目</p>
                    <p className="font-medium">{selected.project?.name || "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">关键词</p>
                    <p className="font-medium">{selected.keyword?.keyword || "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">模型</p>
                    <p className="font-medium">{selected.modelName || "—"}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">SEO 自检分</p>
                    <p className={cn("font-semibold", selected.seoScore != null ? scoreColor(selected.seoScore) : "")}>
                      {selected.seoScore ?? "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">创建时间</p>
                    <p className="font-medium">{fmtDate(selected.createdAt)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">审核时间</p>
                    <p className="font-medium">{fmtDate(selected.reviewedAt)}</p>
                  </div>
                  {selected.publishedAt && (
                    <>
                      <div>
                        <p className="text-xs text-slate-400">发布时间</p>
                        <p className="font-medium">{fmtDate(selected.publishedAt)}</p>
                      </div>
                       <div className="col-span-2">
                          <p className="text-xs text-slate-400">发布链接</p>
                          {selected.publishedUrl ? (
                            <a
                              href={selected.publishedUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="block truncate font-medium text-[#7E67F6] hover:underline"
                            >
                              {selected.publishedUrl}
                            </a>
                          ) : (
                            <p className="truncate font-medium">—</p>
                          )}
                        </div>
                    </>
                  )}
                </div>

                {/* 审核意见 */}
                {selected.reviewNotes && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/60 p-3">
                    <p className="text-xs font-medium text-amber-700">审核意见</p>
                    <p className="mt-1 text-sm text-amber-800">{selected.reviewNotes}</p>
                  </div>
                )}

                {/* AI 标记与可信度(PRD 8.1 低可信度标记 + PRD 11 合规) */}
                <div
                  className={cn(
                    "rounded-lg border p-3",
                    isLowConfidence(selected.confidence) ? "border-red-200 bg-red-50/40" : "border-slate-200",
                  )}
                >
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                    AI 标记与可信度
                  </p>
                  <div className="grid gap-2 text-sm sm:grid-cols-3">
                    <div>
                      <p className="text-xs text-slate-400">内容来源</p>
                      <p className="font-medium">{selected.aiGenerated ? "AI 生成" : "人工撰写"}</p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-400">可信度(依据是否充分)</p>
                      <p
                        className={cn(
                          "font-semibold",
                          selected.confidence == null
                            ? "text-slate-400"
                            : isLowConfidence(selected.confidence)
                              ? "text-red-600"
                              : scoreColor(Number(selected.confidence)),
                        )}
                      >
                        {selected.confidence == null ? "未评分(改动前生成)" : Number(selected.confidence)}
                        {isLowConfidence(selected.confidence) ? " · 低可信度" : ""}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-slate-400">已注入披露</p>
                      <p className="font-medium">
                        {selected.aiDisclosure
                          ? `${AI_DISCLOSURE_LABELS[selected.aiDisclosure] ?? selected.aiDisclosure}${selected.aiMarkedAt ? ` · ${fmtDate(selected.aiMarkedAt)}` : ""}`
                          : selected.aiGenerated
                            ? "尚未发布过"
                            : "不需要(非 AI 内容)"}
                      </p>
                    </div>
                  </div>
                  {selected.confidenceReasons && selected.confidenceReasons.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {selected.confidenceReasons.map((r) => (
                        <li key={r.code} className="flex items-start gap-1.5 text-xs text-slate-600">
                          <span
                            className={cn(
                              "mt-[3px] size-1.5 shrink-0 rounded-full",
                              r.penalty < 0 ? "bg-emerald-500" : "bg-amber-500",
                            )}
                          />
                          <span>
                            {r.detail}
                            <span className={cn("ml-1", r.penalty < 0 ? "text-emerald-600" : "text-slate-400")}>
                              ({r.penalty > 0 ? `-${r.penalty}` : `+${Math.abs(r.penalty)}`})
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2">
                    <p className="text-[11px] text-slate-400">
                      {selected.confidenceAdjustedAt
                        ? `人工修正过：${fmtDate(selected.confidenceAdjustedAt)}${selected.confidenceAdjustedBy ? ` · ${selected.confidenceAdjustedBy}` : ""}`
                        : "可信度来自生成时的依据；审核通过或人工改写会自动加分"}
                    </p>
                    {!adjusting && (
                      <Button size="sm" variant="outline" onClick={() => setAdjusting(true)} disabled={busy}>
                        人工修正可信度
                      </Button>
                    )}
                  </div>

                  {adjusting && (
                    <div className="mt-2 space-y-2 rounded-md bg-white/70 p-2 ring-1 ring-slate-200">
                      <div className="flex flex-wrap items-end gap-2">
                        <label className="text-xs">
                          <span className="block text-slate-500">目标分（0~100）</span>
                          <Input
                            className="mt-1 w-24 bg-white"
                            value={adjustScore}
                            onChange={(e) => setAdjustScore(e.target.value)}
                            inputMode="numeric"
                            placeholder="80"
                          />
                        </label>
                        <label className="min-w-[240px] flex-1 text-xs">
                          <span className="block text-slate-500">修正说明（必填，会写进留痕）</span>
                          <Input
                            className="mt-1 bg-white"
                            value={adjustNote}
                            onChange={(e) => setAdjustNote(e.target.value)}
                            placeholder="例如：已补齐数据来源并人工核对事实"
                          />
                        </label>
                      </div>
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => setAdjusting(false)} disabled={adjustBusy}>
                          取消
                        </Button>
                        <Button size="sm" onClick={() => void doAdjustConfidence()} disabled={adjustBusy}>
                          {adjustBusy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Check className="mr-1 size-3.5" />}
                          提交修正
                        </Button>
                      </div>
                    </div>
                  )}
                </div>

                {/* 大纲审核门(PRD 7.4):待确认大纲的文章只有大纲,没有正文 */}
                {selected && showOutline && (
                  <div className="rounded-lg border border-[#7E67F6]/30 bg-[#7E67F6]/5 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <ListTree className="size-3.5" /> 大纲({selectedOutline.sections.length} 节)
                      </p>
                      {selected.status === "outline_review" && (
                        <span className="rounded bg-[#7E67F6]/10 px-1.5 py-0.5 text-[11px] font-medium text-[#7E67F6]">
                          正文尚未生成,确认大纲后才会开始写作
                        </span>
                      )}
                    </div>

                    {outlineNotice && <p className="mb-2 text-xs text-emerald-700">{outlineNotice}</p>}

                    {selectedOutline.title && (
                      <p className="text-sm font-medium text-slate-900">{selectedOutline.title}</p>
                    )}
                    {selectedOutline.metaDescription && (
                      <p className="mt-0.5 text-xs text-slate-500">Meta 描述:{selectedOutline.metaDescription}</p>
                    )}

                    {selectedOutline.sections.length === 0 ? (
                      <p className="mt-2 text-xs text-slate-400">该文章没有可用的大纲内容(接口未返回 sections)</p>
                    ) : (
                      <ol className="mt-2 space-y-1.5">
                        {selectedOutline.sections.map((s, i) => (
                          <li
                            key={`${s.type}-${i}`}
                            className="rounded-md bg-white/80 p-2 ring-1 ring-slate-200/70"
                          >
                            <div className="flex items-start gap-2">
                              <span className="mt-[1px] shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                {OUTLINE_SECTION_LABELS[s.type] ?? s.type}
                              </span>
                              <span className="text-sm text-slate-800">{s.text}</span>
                            </div>
                            {s.suggestions && <p className="mt-1 text-xs text-slate-500">建议:{s.suggestions}</p>}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                )}

                {/* 编辑区 */}
                {editing ? (
                  <div className="space-y-3">
                    <label className="block text-sm">
                        <span className="text-xs text-slate-500">发布链接（可选，留空则使用站内地址 /blog/文章ID）</span>
                        <Input
                          className="mt-1 bg-white"
                          value={publishUrl}
                          onChange={(e) => setPublishUrl(e.target.value)}
                          placeholder="留空自动使用站内地址，或填写你的外部链接"
                        />
                      </label>
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditing(false)} disabled={busy}>
                        取消
                      </Button>
                      <Button size="sm" onClick={doSaveEdit} disabled={busy}>
                        {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Check className="mr-1 size-3.5" />}
                        保存修改
                      </Button>
                    </div>
                  </div>
                ) : selected.contentHtml ? (
                  <div className="rounded-lg border bg-muted/20 p-3">
                    <p className="mb-2 text-xs font-medium text-slate-500">预览</p>
                    <iframe
                      title="文章预览"
                      sandbox=""
                      srcDoc={selected.contentHtml}
                      className="min-h-[320px] w-full rounded-md bg-white"
                    />
                  </div>
                ) : (
                  <div className="rounded-lg border border-dashed p-6 text-center text-sm text-slate-400">
                    这篇还没有正文内容
                    {selected.status === "outline_review"
                      ? "：确认大纲后才会进入正文生成"
                      : selected.status === "draft"
                        ? "：点上方「生成正文」,AI 会按已确认的大纲写这一篇"
                        : "（接口未返回 content_html）"}
                  </div>
                )}

                {/* 操作区 */}
                <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
                  {/* 待确认大纲的文章还没有正文,给"编辑正文"入口只会让人把空正文存回去 */}
                  {!editing && selected.status !== "outline_review" && (
                    <Button size="sm" variant="outline" onClick={() => setEditing(true)} disabled={busy}>
                      <Pencil className="mr-1 size-3.5" /> 编辑
                    </Button>
                  )}
                  {OUTLINE_EDITABLE_STATUSES.includes(selected.status) && (
                    <Button size="sm" variant="outline" onClick={doRegenerateOutline} disabled={busy}>
                      {busy ? (
                        <Loader2 className="mr-1 size-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="mr-1 size-3.5" />
                      )}
                      重做大纲
                    </Button>
                  )}
                  {selected.status === "outline_review" && (
                    <>
                      <Button size="sm" onClick={doApproveOutline} disabled={busy}>
                        <Check className="mr-1 size-3.5" /> 确认大纲
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => setConfirming("reject")} disabled={busy}>
                        驳回
                      </Button>
                    </>
                  )}
                  {/* 确认大纲之后的那一站:还没有正文,给一个就着本篇生成正文的入口。
                      有正文的草稿不再显示 —— 覆盖人工编辑是数据丢失,改写请走「分段重写」。 */}
                  {selected.status === "draft" && !selected.contentHtml?.trim() && selected.outlineJson && (
                    <Button size="sm" onClick={doGenerateBody} disabled={busy}>
                      {busy ? (
                        <Loader2 className="mr-1 size-3.5 animate-spin" />
                      ) : (
                        <Wand2 className="mr-1 size-3.5" />
                      )}
                      生成正文
                    </Button>
                  )}
                  {(selected.status === "draft" || selected.status === "rejected") && (
                    <Button size="sm" variant="outline" onClick={doSubmit} disabled={busy}>
                      <Send className="mr-1 size-3.5" /> 提交审核
                    </Button>
                  )}
                  {selected.status === "in_review" && (
                    <>
                      <Button size="sm" className="bg-blue-600 hover:bg-blue-700" onClick={doApprove} disabled={busy}>
                        <Check className="mr-1 size-3.5" /> 审核通过
                      </Button>
                      <Button size="sm" variant="destructive" onClick={() => setConfirming("reject")} disabled={busy}>
                        驳回
                      </Button>
                    </>
                  )}
                  {(selected.status === "approved" || selected.status === "published") && (
                    <Button size="sm" onClick={() => setConfirming("publish")} disabled={busy}>
                      <Rocket className="mr-1 size-3.5" /> {selected.status === "published" ? "重新发布" : "发布"}
                    </Button>
                  )}
                  {ROLLBACKABLE_STATUSES.includes(selected.status) && (
                    <Button size="sm" variant="outline" onClick={() => setConfirming("rollback")} disabled={busy}>
                      <Undo2 className="mr-1 size-3.5" /> 回退
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-red-500 hover:text-red-600"
                    onClick={doDelete}
                    disabled={busy}
                  >
                    <Trash2 className="mr-1 size-3.5" /> 删除
                  </Button>
                </div>

                {/* 驳回表单(正文驳回与大纲驳回共用,提交的端点按状态区分) */}
                {confirming === "reject" && (
                  <div className="space-y-2 rounded-lg border border-red-100 bg-red-50/50 p-3">
                    <textarea
                      value={rejectNote}
                      onChange={(e) => setRejectNote(e.target.value)}
                      placeholder="驳回原因（必填），将作为审核意见保存"
                      className="min-h-[70px] w-full rounded-md border bg-white px-3 py-2 text-sm"
                    />
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setConfirming(null)} disabled={busy}>
                        取消
                      </Button>
                      <Button size="sm" variant="destructive" onClick={doReject} disabled={busy}>
                        {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
                        确认驳回
                      </Button>
                    </div>
                  </div>
                )}

                {/* 回退表单(note 可选) */}
                {confirming === "rollback" && (
                  <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/50 p-3">
                    <p className="text-xs text-slate-600">
                      回退会把这篇送回上一个审核节点:草稿 / 已驳回 / 待审核 → 待确认大纲,已通过 → 待审核,正文保留。
                    </p>
                    <textarea
                      value={rollbackNote}
                      onChange={(e) => setRollbackNote(e.target.value)}
                      placeholder="回退说明（可选），会作为审核意见保存"
                      className="min-h-[70px] w-full rounded-md border bg-white px-3 py-2 text-sm"
                    />
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setConfirming(null)} disabled={busy}>
                        取消
                      </Button>
                      <Button size="sm" onClick={doRollback} disabled={busy}>
                        {busy ? (
                          <Loader2 className="mr-1 size-3.5 animate-spin" />
                        ) : (
                          <Undo2 className="mr-1 size-3.5" />
                        )}
                        确认回退
                      </Button>
                    </div>
                  </div>
                )}

                {/* 发布表单 */}
                {confirming === "publish" && (
                  <div className="space-y-2 rounded-lg border border-blue-100 bg-blue-50/50 p-3">
                    <label className="block text-sm">
                      <span className="text-xs text-slate-500">发布目标</span>
                      <select
                        className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm"
                        value={cmsSiteId}
                        onChange={(e) => {
                          const next = e.target.value
                          setCmsSiteId(next)
                          // 换目标站点时同步该站点的披露策略作为默认值
                          const site = cmsSites.find((s) => String(s.id) === next)
                          setPublishDisclosure(site?.aiDisclosure ?? DEFAULT_AI_DISCLOSURE)
                        }}
                      >
                        <option value="">站内发布（/blog/文章ID）</option>
                        {cmsSites.map((s) => (
                          <option key={s.id} value={String(s.id)}>
                            {s.name}（{s.kind}）
                          </option>
                        ))}
                      </select>
                    </label>

                    {selected.aiGenerated && (
                      <label className="block text-sm">
                        <span className="text-xs text-slate-500">
                          AI 披露方式（PRD 11 合规）：默认取站点策略，本次可单独覆盖
                        </span>
                        <select
                          className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm"
                          value={publishDisclosure}
                          onChange={(e) => setPublishDisclosure(e.target.value)}
                        >
                          {AI_DISCLOSURE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    {!cmsSiteId && selected.aiGenerated && (
                      <p className="text-[11px] text-slate-500">
                        站内发布会在渲染 /blog/文章ID 时注入标记；若填了外部链接，标记方式由该站点自理，
                        系统不会把这篇记为「已披露」。
                      </p>
                    )}

                    {cmsSiteId ? (
                      <label className="block text-sm">
                        <span className="text-xs text-slate-500">
                          推送状态：草稿不会改变本站文章状态，发布才会标记为已发布
                        </span>
                        <select
                          className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm"
                          value={cmsStatus}
                          onChange={(e) => setCmsStatus(e.target.value === "draft" ? "draft" : "publish")}
                        >
                          <option value="publish">直接发布（publish）</option>
                          <option value="draft">推为草稿（draft）</option>
                        </select>
                      </label>
                    ) : (
                      <label className="block text-sm">
                        <span className="text-xs text-slate-500">发布链接（可选，如站点 URL 或 CMS 文章地址）</span>
                        <Input
                          className="mt-1 bg-white"
                          value={publishUrl}
                          onChange={(e) => setPublishUrl(e.target.value)}
                          placeholder="https://example.com/blog/my-post"
                        />
                      </label>
                    )}

                    {cmsSiteId && (
                      <div className="space-y-2 rounded-lg border border-blue-100 bg-white/70 p-2">
                        <p className="text-[11px] text-slate-500">
                          分类 / 标签填名称，英文逗号或中文逗号分隔；远端站点上没有的会自动新建。留空则不带，文章按远端默认归类。
                        </p>
                        <div className="grid gap-2 sm:grid-cols-2">
                          <Input
                            className="bg-white"
                            value={publishCategories}
                            onChange={(e) => setPublishCategories(e.target.value)}
                            placeholder="分类(逗号分隔,如 行业观察,技术)"
                          />
                          <Input
                            className="bg-white"
                            value={publishTags}
                            onChange={(e) => setPublishTags(e.target.value)}
                            placeholder="标签(逗号分隔,如 SEO,AI 搜索)"
                          />
                        </div>
                        <Input
                          className="bg-white"
                          value={publishFeaturedImage}
                          onChange={(e) => setPublishFeaturedImage(e.target.value)}
                          placeholder="特色图 URL（可选，仅 PNG/JPEG/GIF/WebP）"
                        />
                        <p className="text-[11px] text-slate-400">
                          特色图会先导入对方媒体库再设为封面；alt 文本默认取文章标题。
                        </p>
                      </div>
                    )}

                    {cmsSites.length === 0 && (
                      <p className="text-[11px] text-slate-500">
                        还没有配置外部站点。可在「设置 → CMS 发布目标」里添加 WordPress 或 webhook 站点。
                      </p>
                    )}

                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setConfirming(null)} disabled={busy}>
                        取消
                      </Button>
                      <Button size="sm" onClick={doPublish} disabled={busy}>
                        {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Rocket className="mr-1 size-3.5" />}
                        确认发布
                      </Button>
                    </div>
                  </div>
                )}

                {/* 发布历史(CMS 发布审计) */}
                {publishRecords.length > 0 && (
                  <div className="rounded-lg border border-slate-100 p-3">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">发布记录</p>
                    <div className="space-y-1.5">
                      {publishRecords.slice(0, 5).map((r) => (
                        <div key={r.id} className="flex flex-wrap items-center gap-2 text-[12px]">
                          <span
                            className={
                              r.status === "success"
                                ? "rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-700"
                                : "rounded bg-red-50 px-1.5 py-0.5 font-medium text-red-700"
                            }
                          >
                            {r.status === "success" ? "成功" : "失败"}
                          </span>
                          <span className="text-slate-500">{r.siteKind}</span>
                          <span
                            className={
                              r.disclosure && r.disclosure !== "none"
                                ? "rounded bg-emerald-50 px-1.5 py-0.5 text-emerald-700"
                                : "rounded bg-slate-100 px-1.5 py-0.5 text-slate-500"
                            }
                          >
                            {r.disclosure ? (AI_DISCLOSURE_LABELS[r.disclosure] ?? r.disclosure) : "未记录披露"}
                          </span>
                          {r.remoteUrl ? (
                            <a href={r.remoteUrl} target="_blank" rel="noreferrer" className="max-w-[240px] truncate text-[#7E67F6] hover:underline">
                              {r.remoteUrl}
                            </a>
                          ) : (
                            <span className="max-w-[240px] truncate text-slate-400">{r.errorMessage ?? "—"}</span>
                          )}
                          <span className="text-slate-400">{fmtDate(r.createdAt)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }