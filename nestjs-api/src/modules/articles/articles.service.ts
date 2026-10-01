import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
  import { InjectRepository } from '@nestjs/typeorm'
  import { Repository } from 'typeorm'
  import { AiTask, Article, ArticleRevision, Keyword } from '../../entities'
  import { AiClientService } from '../../common/ai-client.service'
  import { TaskProgressService } from '../../common/task-progress.service'
  import {
    applyHumanAdjustment,
    DEFAULT_AI_DISCLOSURE,
    scoreTrust,
    trustFromStored,
    type HumanTrustAction,
  } from '../../common/ai-disclosure'
  import { ProjectsService } from '../projects/projects.service'
  import type { AuditIssue } from '../audits/audits.service'

    export interface OutlineDraft {
      title?: string
      meta_description?: string
      sections?: Array<{ type: string; text: string; suggestions?: string }>
      [key: string]: unknown
    }

    interface RagChunk {
      source_url: string
      chunk: string
    }

    /**
     * 状态机:当前状态 -> 允许跳转到的状态。
     *
     * outline_review 是 PRD 7.4「人工审核门」里的大纲节点:大纲生成完先落库停在这里,
     * 等人确认(draft)或驳回(rejected)之后才允许生成正文。此前大纲只存在于前端内存里,
     * 服务端既不落库也不阻塞 —— "人工门"实际上只是个页面交互,刷新即失效、也无法追溯。
     *
     * 回退边(draft/rejected/in_review/approved -> outline_review)是 PRD 同一条款里的
     * 「人工继续或回退」:审核不过不必只能驳回重来,可以退回大纲节点重做结构。
     */
    const REVIEW_FLOW: Record<string, string[]> = {
      outline_review: ['draft', 'rejected'],
      draft: ['in_review', 'outline_review'],
      rejected: ['in_review', 'outline_review'],
      in_review: ['approved', 'rejected', 'outline_review'],
      approved: ['published', 'in_review'],
      // 允许「再次发布」:外部 CMS 发布路径本就允许对已发布文章重发(见 cms.service),
      // 站内保持同样语义。合规修复(给老文章补上披露)依赖这条路径,否则已发布文章
      // 永远拿不到披露凭据 —— 报表会一直提示"未披露"却无从修复。
      published: ['published'],
    }

    /** 回退目标:每个审核节点的"上一站"。没有上一站的(已发布)不允许回退。 */
    const ROLLBACK_TARGET: Record<string, string> = {
      draft: 'outline_review',
      rejected: 'outline_review',
      in_review: 'outline_review',
      approved: 'in_review',
    }

    @Injectable()
    export class ArticlesService {
      constructor(
        @InjectRepository(Article) private readonly articles: Repository<Article>,
        @InjectRepository(AiTask) private readonly tasks: Repository<AiTask>,
        @InjectRepository(ArticleRevision) private readonly revisions: Repository<ArticleRevision>,
        private readonly ai: AiClientService,
        private readonly projects: ProjectsService,
        private readonly progress: TaskProgressService,
      ) {}

      /**
       * 记录一次人工改写事件(PRD 2.2「人工修改比例」的埋点)。
       * 埋点失败不能影响主流程 —— 指标是观测,不是业务依赖。
       */
      private async recordRevision(input: {
        articleId: number
        projectId?: number | null
        kind:
          | 'stage_regen'
          | 'manual_html'
          | 'status_reject'
          | 'confidence_adjust'
          // 人工审核门(PRD 7.4):大纲确认 / 大纲驳回 / 大纲重做 / 回到上一节点
          | 'outline_approve'
          | 'outline_reject'
          | 'outline_regenerate'
          | 'rollback'
        stageKey?: string | null
        notes?: string | null
      }): Promise<void> {
        try {
          await this.revisions.save(
            this.revisions.create({
              articleId: input.articleId,
              projectId: input.projectId ?? null,
              kind: input.kind,
              stageKey: input.stageKey ?? null,
              source: 'human',
              notes: input.notes ?? null,
            }),
          )
        } catch (e) {
          console.warn(`人工改写埋点写入失败 article=${input.articleId}: ${e}`)
        }
      }

      list(projectId?: number) {
        const where = projectId ? { project: { id: projectId } } : {}
        return this.articles.find({
          where,
          order: { id: 'DESC' },
          take: 200,
          relations: { project: true, keyword: true },
        })
      }

      async findOne(id: number) {
        const article = await this.articles.findOne({ where: { id }, relations: { project: true, keyword: true } })
        if (!article) throw new NotFoundException('文章不存在')
        return article
      }

      async update(id: number, dto: { title?: string; content_html?: string; review_notes?: string }) {
        const article = await this.findOne(id)
        if (dto.title !== undefined) article.title = dto.title
        const htmlChanged = dto.content_html !== undefined && dto.content_html !== article.contentHtml
        if (dto.content_html !== undefined) article.contentHtml = dto.content_html
        if (dto.review_notes !== undefined) article.reviewNotes = dto.review_notes
        await this.articles.save(article)
        // 只有正文真的被改过才留痕:前端保存时会整篇回传,不做内容比对会把「保存」
        // 全记成人工改写,直接污染 PRD 2.2 的人工修改比例
        if (htmlChanged) {
          await this.recordRevision({
            articleId: id,
            projectId: article.project?.id ?? null,
            kind: 'manual_html',
            notes: '人工提交整篇正文',
          })
          // 人工动过正文 → 可信度不再只是「生成时的依据」,补一条人工加分
          await this.adjustConfidenceFor(id, 'human_rewrite', {})
        }
        return this.findOne(id)
      }

      /**
       * 人工修正可信度(审核通过 / 人工改写 / 手工设定)。
       *
       * 为什么要有这条入口:可信度原本是生成那一刻的「依据评分」,写完就冻结 ——
       * 一篇因为素材库空而降级生成的文章,人工补齐事实并审核通过之后,分数却永远
       * 停在 60,报表与文章库会一直把它当低可信度。人工动作必须能反映进这个数字,
       * 而且必须留痕(谁、什么时候、依据是什么),否则分数就成了不可追溯的臆断。
       */
      private async adjustConfidenceFor(
        articleId: number,
        kind: HumanTrustAction,
        opts: { target?: number; note?: string; actor?: string | null },
      ) {
        const article = await this.findOne(articleId)
        const before = trustFromStored(article.confidence, article.confidenceReasons)
        const after = applyHumanAdjustment(before, { kind, ...opts })
        if (after.confidence === before.confidence && after.reasons.length === before.reasons.length) {
          return { confidence: after.confidence, changed: false, reasons: after.reasons }
        }
        await this.articles.update(articleId, {
          confidence: after.confidence,
          // jsonb 数组过不了 TypeORM 的 DeepPartial 类型检查,整体断言(既有代码同样做法)
          confidenceReasons: after.reasons,
          confidenceAdjustedAt: new Date(),
          confidenceAdjustedBy: opts.actor ?? null,
        } as any)
        await this.recordRevision({
          articleId,
          projectId: article.project?.id ?? null,
          kind: 'confidence_adjust',
          notes: `${kind}:${before.confidence} → ${after.confidence}${opts.note ? ` · ${opts.note}` : ''}`,
        })
        return { confidence: after.confidence, changed: true, reasons: after.reasons, before: before.confidence }
      }

      /** 对外的手工修正入口:目标分 + 必填说明 */
      async adjustConfidence(
        id: number,
        dto: { confidence: number; note: string },
        actor?: string | null,
      ) {
        const article = await this.findOne(id)
        const target = Number(dto.confidence)
        if (!Number.isFinite(target) || target < 0 || target > 100) {
          throw new BadRequestException('可信度分数必须是 0~100 的整数')
        }
        const note = (dto.note ?? '').trim()
        if (note.length < 4) throw new BadRequestException('人工修正可信度必须填写说明(至少 4 个字),用于回溯')
        const result = await this.adjustConfidenceFor(id, 'manual_override', {
          target: Math.round(target),
          note,
          actor: actor ?? null,
        })
        return {
          articleId: id,
          confidence: result.confidence,
          changed: result.changed,
          reasons: result.reasons,
          aiGenerated: article.aiGenerated,
        }
      }

      /**
       * 人工审核门被裁决之后,把对应任务的 pending_review 收掉。
       *
       * 不做这一步会出现一个死循环式的假象:文章已经审核通过了,可任务永远停在
       * 「待人工审核」—— 任务中心的筛选、告警页的 pending_review 计数、报表的人工
       * 介入统计会一直把这篇当成"还没人管"。任务是通过 output_json.article_id
       * 关联到文章的(生成任务落库时写入)。
       */
      private async settleReviewTasks(articleId: number, decision: string): Promise<void> {
        try {
          await this.tasks
            .createQueryBuilder()
            .update(AiTask)
            .set({
              status: 'completed',
              stage: `review_${decision}`,
              finishedAt: new Date(),
              updatedAt: new Date(),
            })
            .where('status = :pending', { pending: 'pending_review' })
            .andWhere("output_json->>'article_id' = :articleId", { articleId: String(articleId) })
            .execute()
        } catch (e) {
          // 收尾失败不该让审核动作本身回滚:文章状态已经变了,这里只影响任务视图的准确性
          console.warn(`审核任务收尾失败 article=${articleId}: ${e}`)
        }
      }

      async approve(id: number, note?: string) {
        const article = await this.findOne(id)
        // 大纲节点的人工门(PRD 7.4):确认大纲后放行到 draft,正文才会开始生成
        if (article.status === 'outline_review') {
          this.assertTransition(article, '确认大纲', 'draft')
          await this.articles.update(id, {
            status: 'draft',
            reviewedAt: new Date(),
            reviewNotes: note?.trim() || article.reviewNotes,
          })
          await this.recordRevision({
            articleId: id,
            projectId: article.project?.id ?? null,
            kind: 'outline_approve',
            notes: note?.trim() || '大纲确认通过',
          })
          await this.settleReviewTasks(id, 'outline_approved')
          return this.findOne(id)
        }
        this.assertTransition(article, '审核通过', 'approved')
        await this.articles.update(id, {
          status: 'approved',
          reviewNotes: note?.trim() || article.reviewNotes,
          reviewedAt: new Date(),
        })
        // 审核通过 = 有人对内容负责了,给可信度加回一档(幂等:重复审核不叠加)
        await this.adjustConfidenceFor(id, 'human_reviewed', { actor: note?.trim() ? `审核人:${note.trim()}` : null })
        await this.settleReviewTasks(id, 'approved')
        return this.findOne(id)
      }

      /**
       * 回退到上一节点(PRD 7.4「人工继续或回退」)。
       *
       * 与「驳回」的区别:驳回是终态(rejected),要求填意见并算作返工信号;
       * 回退是把内容送回上一个审核节点重做,正文保留 —— 适合"结构不对但内容可用"
       * 的情况:退回大纲节点改完结构再往前走,不必整篇重生成。
       */
      async rollback(id: number, note?: string) {
        const article = await this.findOne(id)
        const target = ROLLBACK_TARGET[article.status]
        if (!target) {
          throw new BadRequestException(`当前状态「${article.status}」没有可回退的上一节点`)
        }
        this.assertTransition(article, '回退', target)
        await this.articles.update(id, {
          status: target,
          reviewNotes: note?.trim() || article.reviewNotes,
        })
        await this.recordRevision({
          articleId: id,
          projectId: article.project?.id ?? null,
          kind: 'rollback',
          notes: `${article.status} → ${target}${note?.trim() ? ` · ${note.trim()}` : ''}`,
        })
        await this.settleReviewTasks(id, `rolled_back_to_${target}`)
        return this.findOne(id)
      }

      /** 允许重做大纲的状态:还没进入正文审核流程的都在内 */
      private static readonly OUTLINE_EDITABLE = new Set(['outline_review', 'draft', 'rejected'])

      /**
       * 允许「就地补正文」的状态 —— 即确认大纲之后的那一站(draft)。
       *
       * 刻意不含 outline_review:从那里写正文等于绕过大纲确认门(PRD 7.4 的门就白设了)。
       * 也不含 rejected:驳回后要先重做大纲并重新确认,而不是直接铺正文。
       */
      private static readonly BODY_FILLABLE = new Set(['draft'])

      /**
       * 就地生成正文的资格校验(PRD 7.4:确认大纲 → 在同一篇里生成正文)。
       *
       * 为什么必须**在调用模型之前**跑:模型生成整篇正文是本地最慢的一步(十几秒到几分钟),
       * 如果先跑完再在校验处抛错,每次非法请求都要白烧一次完整生成。
       *
       * 两道闸 —— 状态必须是 BODY_FILLABLE,且当前没有正文。正文可能是人工编辑过的,
       * 静默覆盖就是数据丢失,比"按钮点不动"严重得多;已有正文要改写请走「分段重写」。
       *
       * 项目归属:project_id 来自请求体(ProjectScopeGuard 靠它判 ACL),而文章行自己也
       * 记着项目,两者不一致时按"文章不在你的项目里"处理 —— 否则一个成员可以带上自己
       * 项目的 project_id、却指名写别人项目的文章。
       */
      private async assertBodyTarget(articleId: number, expectProjectId?: number) {
        const article = await this.findOne(articleId)
        if (expectProjectId && article.project?.id !== expectProjectId) {
          throw new NotFoundException(`文章 #${articleId} 不存在`)
        }
        if (!ArticlesService.BODY_FILLABLE.has(article.status)) {
          throw new BadRequestException(
            `文章 #${articleId} 当前状态「${article.status}」不允许就地生成正文(仅 ${[...ArticlesService.BODY_FILLABLE].join(' / ')})`,
          )
        }
        if (article.contentHtml?.trim()) {
          throw new BadRequestException(
            `文章 #${articleId} 已有正文,就地生成会覆盖它;如需改写请用「分段重写」`,
          )
        }
        return article
      }

      /** 资格已在 assertBodyTarget 校验过,这里只负责落笔 */
      private async writeBodyIntoArticle(
        articleId: number,
        existingTitle: string | null,
        body: {
          title: string
          html: string
          outline: OutlineDraft
          modelProvider: string | null
          modelName: string | null
        },
      ) {
        await this.articles.update(articleId, {
          title: body.title || existingTitle,
          contentHtml: body.html,
          outlineJson: body.outline as Record<string, unknown>,
          status: 'draft',
          modelProvider: body.modelProvider,
          modelName: body.modelName,
          aiGenerated: true,
        } as any)
        return await this.findOne(articleId)
      }

      /**
       * 针对已有文章重做大纲(回退到大纲节点之后的"再试一次")。
       * 复用 generateOutline,所以 RAG 检索、任务留痕、模型归因全部一致。
       *
       * task_id:异步入队时由 worker 传入,复用队列里已建好的任务行,不再新建一条。
       */
      async regenerateOutlineForArticle(
        id: number,
        dto: { intent?: string; with_rag?: boolean; task_id?: number } = {},
      ) {
        const article = await this.findOne(id)
        if (!ArticlesService.OUTLINE_EDITABLE.has(article.status)) {
          throw new BadRequestException(
            `当前状态「${article.status}」不允许重做大纲(仅 ${[...ArticlesService.OUTLINE_EDITABLE].join(' / ')})`,
          )
        }
        const keyword = article.keyword?.keyword ?? article.title ?? ''
        if (!keyword.trim()) throw new BadRequestException('文章既无关联关键词也无标题,无法重做大纲')

        const result = await this.generateOutline({
          keyword,
          intent: dto.intent,
          project_id: article.project?.id,
          with_rag: dto.with_rag,
          // 复用队列行(异步路径),并把这篇文章记进任务的 output_json ——
          // 异步调用方只能靠回读任务知道"这次重做的是哪一篇"
          task_id: dto.task_id,
          link_article_id: id,
        })

        // jsonb 字段在 TypeORM 的 DeepPartial 里过不了类型检查,整体断言(既有代码同样做法)
        await this.articles.update(id, {
          outlineJson: result.outline as Record<string, unknown>,
          title: (result.outline.title as string) || article.title,
        } as any)
        await this.recordRevision({
          articleId: id,
          projectId: article.project?.id ?? null,
          kind: 'outline_regenerate',
          notes: `重做大纲(${result.outline.sections?.length ?? 0} 节,rag_chunks=${result.ragChunks})`,
        })

        return {
          articleId: id,
          taskId: result.taskId,
          outline: result.outline,
          model: result.model,
          provider: result.provider,
          ragChunks: result.ragChunks,
        }
      }

      async remove(id: number) {
        const article = await this.findOne(id)
        await this.articles.remove(article)
        return { id }
      }

      private assertTransition(article: Article, action: string, ...to: string[]) {
        const allowed = REVIEW_FLOW[article.status] ?? []
        if (!to.some((s) => allowed.includes(s))) {
          throw new BadRequestException(`当前状态「${article.status}」不允许执行「${action}」`)
        }
      }

      async submitReview(id: number) {
        const article = await this.findOne(id)
        this.assertTransition(article, '提交审核', 'in_review')
        await this.articles.update(id, { status: 'in_review' })
        return this.findOne(id)
      }

      async reject(id: number, note: string) {
        const article = await this.findOne(id)
        this.assertTransition(article, '驳回', 'rejected')
        if (!note?.trim()) throw new BadRequestException('驳回必须填写审核意见')
        const fromOutline = article.status === 'outline_review'
        await this.articles.update(id, {
          status: 'rejected',
          reviewNotes: note.trim(),
          reviewedAt: new Date(),
        })
        // 驳回意味着要返工,是人工干预信号(单独统计,不计入段落改写比例)。
        // 大纲被驳回与正文被驳回分开记:前者说明选题/结构有问题,后者才是写作问题。
        await this.recordRevision({
          articleId: id,
          projectId: article.project?.id ?? null,
          kind: fromOutline ? 'outline_reject' : 'status_reject',
          notes: note.trim(),
        })
        await this.settleReviewTasks(id, fromOutline ? 'outline_rejected' : 'rejected')
        return this.findOne(id)
      }

      async publish(id: number, url?: string) {
          const article = await this.findOne(id)
          this.assertTransition(article, '发布', 'published')
          const base = (process.env.PUBLIC_BASE_URL || 'http://localhost:3000').replace(/\/+$/, '')
          const publishedUrl = url?.trim() || `${base}/blog/${id}`
          // 只有发布到我们自己渲染的站内公开页时才记披露快照:main.ts 会给那一页注入
          // 标记,所以这是事实。用户手填外部 URL 时我们无法知道那个页面上有什么,
          // 记成"已披露"就是谎报 —— 宁可让报表显示"未披露",也不编这条凭据。
          const ownPublicPage = !url?.trim() || publishedUrl.startsWith(base)
          await this.articles.update(id, {
            status: 'published',
            publishedUrl,
            publishedAt: new Date(),
            ...(article.aiGenerated && ownPublicPage
              ? { aiDisclosure: article.aiDisclosure ?? DEFAULT_AI_DISCLOSURE, aiMarkedAt: new Date() }
              : {}),
          })
          return this.findOne(id)
        }

      async generateOutline(dto: {
        keyword: string
        intent?: string
        project_id?: number
        with_rag?: boolean
        /**
         * true = 把大纲落库成 status='outline_review' 的文章,等人工确认(PRD 7.4 人工审核门)。
         * 不落库时大纲只随响应返回,仍然是"前端内存里的草稿",服务端无法追溯也无法阻塞。
         */
        persist?: boolean
        keyword_id?: number
        /**
         * 把"这次大纲属于哪篇文章"记进任务的 output_json,但**不**新建文章。
         * 用于"给已有文章重做大纲"的异步路径:调用方回读任务才知道改的是哪一篇。
         */
        link_article_id?: number
        // 异步执行时由 worker 传入:复用队列里已建好的任务行,不重复建行
        task_id?: number
      }) {
        const project = dto.project_id
          ? await this.projects.findById(dto.project_id)
          : await this.projects.findOrCreateDefault()

        const task = dto.task_id
          ? { id: dto.task_id }
          : await this.progress.createRunning({
              taskType: 'outline_generate',
              stage: dto.with_rag ? 'rag_search' : 'llm_call',
              inputJson: { keyword: dto.keyword, intent: dto.intent, with_rag: !!dto.with_rag, project_id: project.id },
            })

        try {
          const start = Date.now()
          let contextChunks: RagChunk[] = []
          let ragChunks = 0
          if (dto.with_rag) {
            await this.progress.stage(task.id, 'rag_search', 15, `检索素材库:${dto.keyword}`)
            try {
              const rag = await this.ai.searchRag(project.id, dto.keyword, 6)
              contextChunks = ((rag.data?.results ?? []) as RagChunk[]).map((r) => ({
                source_url: r.source_url,
                chunk: r.chunk,
              }))
              ragChunks = contextChunks.length
            } catch {
              await this.progress.stage(task.id, 'rag_search_failed', 20, '素材检索失败,按常识继续生成')
            }
          }

          await this.progress.stage(task.id, 'llm_call', 45, '模型生成大纲')
          const res = await this.ai.generateOutline(dto.keyword, dto.intent, contextChunks)
          const outline = res.data.outline as OutlineDraft

          // 落库成"待确认的大纲"(PRD 7.4):人工确认(approve)之后才允许生成正文。
          // aiGenerated 保持 false —— 此刻还没有任何模型生成的正文,把它标成 AI 内容
          // 会让合规报表与披露统计虚高。
          let outlineArticleId: number | null = null
          if (dto.persist) {
            const row = await this.articles.save(
              this.articles.create({
                project,
                keyword: dto.keyword_id ? ({ id: dto.keyword_id } as Keyword) : null,
                title: (outline.title as string) || dto.keyword,
                outlineJson: outline as Record<string, unknown>,
                status: 'outline_review',
                aiGenerated: false,
              }),
            )
            outlineArticleId = row.id
          }

          await this.progress.finish(
            task.id,
            {
              status: 'completed',
              stage: 'done',
              outputJson: {
                title: outline.title,
                section_count: outline.sections?.length ?? 0,
                rag_chunks: ragChunks,
                ...(outlineArticleId ? { article_id: outlineArticleId } : {}),
                ...(dto.link_article_id ? { article_id: dto.link_article_id, regenerated: true } : {}),
              },
              durationMs: Date.now() - start,
              traceId: res.trace_id ?? null,
              fallbackCount: res.data?.fallback_count ?? 0,
              modelProvider: res.data.provider ?? null,
              modelName: res.data.model ?? null,
            },
            '大纲已生成',
          )

          return {
            taskId: task.id,
            projectId: project.id,
            outline,
            ragChunks,
            model: res.data.model ?? null,
            provider: res.data.provider ?? null,
            latencyMs: res.duration_ms ?? Date.now() - start,
            // 落库时把文章 id 一并返回:前端据此进入"待确认大纲"的审核动作
            articleId: outlineArticleId ?? dto.link_article_id ?? null,
            status: outlineArticleId ? 'outline_review' : null,
          }
        } catch (e) {
          await this.progress.fail(task.id, e)
          throw e
        }
      }

      private async searchRagChunks(project: { id: number }, query: string) {
        // 检索失败不阻断正文生成:素材库空/embed 失败都返回 0 条,正文按降级常识撰写
        try {
          const rag = await this.ai.searchRag(project.id, query, 6)
          const chunks = ((rag.data?.results ?? []) as Array<{ source_url?: string; chunk?: string }>)
            .map((r) => ({ source_url: r.source_url ?? '', chunk: r.chunk ?? '' }))
            .filter((c) => c.chunk.length > 0)
          return { chunks, count: chunks.length }
        } catch {
          return { chunks: [], count: 0 }
        }
      }

       async generateArticle(dto: {
          keyword: string
          outline: OutlineDraft
          context_chunks?: RagChunk[]
          with_rag?: boolean
          project_id?: number
          keyword_id?: number
          staged?: boolean
          /**
           * 把正文写进已有文章(PRD 7.4:确认大纲后在同一篇里生成正文)。
           * 不传则新建一行 —— 「大纲即用即弃」的老流程完全不受影响。
           */
          article_id?: number
          // 异步执行时由 worker 传入:复用队列里已建好的任务行,不重复建行
          task_id?: number
        }) {
          // 就地生成:资格先判掉,免得非法请求白烧一次整篇生成(见 assertBodyTarget)。
          // 项目归属也以**文章**为准 —— 请求体里的 project_id 只用于 ProjectScopeGuard 的
          // ACL 判定;若缺省就走默认项目,会把 RAG 检索引到另一个项目去。
          const target = dto.article_id ? await this.assertBodyTarget(dto.article_id, dto.project_id) : null
          const project =
            target?.project ??
            (dto.project_id
              ? await this.projects.findById(dto.project_id)
              : await this.projects.findOrCreateDefault())

          const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'article_generate',
                stage: dto.with_rag ? 'rag_search' : 'llm_call',
                inputJson: { keyword: dto.keyword, sections: dto.outline.sections?.length ?? 0, with_rag: !!dto.with_rag, project_id: project.id },
              })

          try {
            const start = Date.now()
            // with_rag 且未显式传入素材时,按 keyword 检索素材库注入正文 prompt
            let contextChunks = (dto.context_chunks ?? []).slice()
            let ragChunks = contextChunks.length
            if (dto.with_rag && contextChunks.length === 0) {
              await this.progress.stage(task.id, 'rag_search', 10, `检索素材库:${dto.keyword}`)
              const r = await this.searchRagChunks(project, dto.keyword)
              contextChunks = r.chunks
              ragChunks = r.count
            }
            // 本地模型写长文是整条链路最耗时的一段,进度先跳到 30,生成完成再由 seo_check 收尾
            await this.progress.stage(task.id, 'llm_call', 30, dto.staged ? '分段生成正文' : '模型生成正文')
            const res = await this.ai.generateArticle(dto.keyword, dto.outline, contextChunks, undefined, undefined, dto.staged)
            const title = (dto.outline.title as string) || dto.keyword

            const row = target
              ? await this.writeBodyIntoArticle(target.id, target.title, {
                  title,
                  html: res.data.html,
                  outline: dto.outline,
                  modelProvider: res.data.provider ?? null,
                  modelName: res.data.model ?? null,
                })
              : await this.articles.save(
                  this.articles.create({
                    project,
                    title,
                    contentHtml: res.data.html,
                    outlineJson: dto.outline,
                    status: 'draft',
                    modelProvider: res.data.provider ?? null,
                    modelName: res.data.model ?? null,
                    // PRD 11 合规:模型参与过生成的内容必须可标记,这里先记事实,
                    // 可信度分等分段/降级信息齐了再补写(见下面 scoreTrust)
                    aiGenerated: true,
                  }),
                )

            // 生成后自动跑 SEO 自检(纯规则检查,开销极小),分数与问题落到任务里;自检失败不影响文章产出
            const selfCheck: { score: number | null; issues: AuditIssue[]; suggestions: string[] } = {
              score: null,
              issues: [],
              suggestions: [],
            }
            await this.progress.stage(task.id, 'seo_check', 85, '生成后 SEO 自检')
            try {
              const audit = await this.ai.auditPage({ html: res.data.html, keyword: dto.keyword })
              const data = (audit.data ?? {}) as { score?: number; issues?: AuditIssue[]; suggestions?: string[] }
              selfCheck.score = data.score ?? 0
              selfCheck.issues = data.issues ?? []
              selfCheck.suggestions = data.suggestions ?? []
            } catch {
              await this.progress.stage(task.id, 'seo_check_failed', 85, 'SEO 自检失败,保留已生成正文')
            }

            // 把 SEO 分写回文章,供文章库列表直接展示
            const pendingReview = selfCheck.score != null && selfCheck.score < 80

            // 低于阈值 = 转人工审核,文章必须真的进入审核队列(in_review),而不是停在 draft。
            // 之前只把**任务**标成 pending_review、文章仍是 draft,导致任务中心的「通过」
            // 一按就 400(draft 在状态机里只能先去 in_review)—— 审核门的按钮实际不可用。
            // 两处口径必须一致:任务说"待审核",文章就得是"待审核"。
            await this.articles.update(row.id, {
              seoScore: selfCheck.score,
              ...(pendingReview ? { status: 'in_review' } : {}),
            })

            const fragments = Array.isArray(res.data.fragments) ? res.data.fragments : null
            const degraded = Array.isArray(res.data.degraded) ? res.data.degraded : []

            // 可信度评分(PRD 8.1:检索为空仍允许降级生成,但结果必须打低可信度标记)。
            // 依据来自三处客观事实:素材命中数、降级跳过的阶段、模型回退次数。
            const trust = scoreTrust({
              ragRequested: !!dto.with_rag,
              ragChunks: dto.with_rag ? ragChunks : null,
              stageCount: fragments?.length ?? 0,
              degradedStages: degraded,
              fallbackCount: res.data?.fallback_count ?? 0,
            })
            await this.articles.update(row.id, {
              confidence: trust.confidence,
              // jsonb 数组在 TypeORM 的 DeepPartial 里过不了类型检查,整体断言(既有代码同样做法)
              confidenceReasons: trust.reasons,
            } as any)

            await this.tasks.update(task.id, {
              status: pendingReview ? 'pending_review' : 'completed',
              stage: pendingReview ? 'seo_check' : 'done',
              outputJson: {
                article_id: row.id,
                title,
                html_chars: res.data.html?.length ?? 0,
                seo_score: selfCheck.score,
                seo_issue_count: selfCheck.issues.length,
                staged: !!dto.staged,
                stage_count: fragments?.length ?? 0,
                degraded_stages: degraded,
                rag_chunks: ragChunks,
                confidence: trust.confidence,
                low_confidence: trust.lowConfidence,
                trust_reasons: trust.reasons.map((r) => r.code),
              } as any,
              durationMs: Date.now() - start,
              traceId: res.trace_id ?? null,
              fallbackCount: res.data?.fallback_count ?? 0,
              modelProvider: res.data.provider ?? null,
              modelName: res.data.model ?? null,
              finishedAt: new Date(),
            })
            // 终态事件:异步 worker 与 SSE 订阅者靠它收尾。这里与上面的 update 重复写一次
            // status/stage,是为了让事件带上 100% 进度(TaskProgressService.finish 幂等)。
            await this.progress.finish(
              task.id,
              {
                status: pendingReview ? 'pending_review' : 'completed',
                stage: pendingReview ? 'seo_check' : 'done',
              },
              pendingReview ? '正文已生成,SEO 自检低于阈值,待人工审核' : '正文已生成',
            )

            return {
              taskId: task.id,
              pendingReview,
              article: {
                id: row.id,
                title: row.title,
                html: row.contentHtml,
                model: res.data.model ?? null,
                provider: res.data.provider ?? null,
                latencyMs: res.duration_ms ?? Date.now() - start,
              },
              seo: {
                score: selfCheck.score,
                issues: selfCheck.issues,
                suggestions: selfCheck.suggestions,
              },
              // 前端据此在结果卡片上直接提示「低可信度」,不必再查库
              trust,
              fragments,
              degraded,
            }
          } catch (e) {
            await this.progress.fail(task.id, e)
            throw e
          }
        }

        async regenerateStage(dto: {
          keyword: string
          outline: OutlineDraft
          stage_key: string
          context_chunks?: RagChunk[]
          with_rag?: boolean
          provider?: string
          model?: string
          project_id?: number
          // 人工改写埋点用:PRD 2.2 需要知道「哪篇文章的哪一段」被重写了
          article_id?: number
          // 异步入队时由 worker 传入:复用队列里已建好的任务行
          task_id?: number
        }) {
          const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault()

          const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'article_stage_regen',
                stage: dto.with_rag ? 'rag_search' : 'llm_call',
                inputJson: { keyword: dto.keyword, stage_key: dto.stage_key, with_rag: !!dto.with_rag, project_id: project.id },
              })

          try {
            const start = Date.now()
            let contextChunks = (dto.context_chunks ?? []).slice()
            let ragChunks = contextChunks.length
            if (dto.with_rag && contextChunks.length === 0) {
              const r = await this.searchRagChunks(project, dto.keyword)
              contextChunks = r.chunks
              ragChunks = r.count
              await this.progress.stage(task.id, 'llm_call', 50, '重新生成该章节')
            }
            const res = await this.ai.regenerateStage({
              keyword: dto.keyword,
              outline: dto.outline,
              stageKey: dto.stage_key,
              contextChunks,
              provider: dto.provider,
              model: dto.model,
            })
            const data = (res.data ?? {}) as { html?: string; status?: string; retries?: number; error?: string | null }
            const ok = data.status === 'ok'

            await this.progress.finish(task.id, {
              status: 'completed',
              stage: 'done',
              outputJson: {
                stage_key: dto.stage_key,
                ok,
                retries: data.retries ?? 0,
                html_chars: data.html?.length ?? 0,
                rag_chunks: ragChunks,
                // 异步执行时前端回读任务取新正文,所以这里要带上 html 本身
                html: data.html ?? '',
                error: ok ? null : (data.error ?? '重新生成失败'),
                article_id: dto.article_id ?? null,
              } as any,
              durationMs: Date.now() - start,
              traceId: res.trace_id ?? null,
              fallbackCount: res.data?.fallback_count ?? 0,
              modelProvider: data.html ? res.data.provider ?? null : null,
              modelName: data.html ? res.data.model ?? null : null,
              finishedAt: new Date(),
            })

            // 只有真正改出了新正文才计入「段落改写」(失败/降级重写没有改变文章内容)
            if (ok && dto.article_id) {
              await this.recordRevision({
                articleId: dto.article_id,
                projectId: project.id,
                kind: 'stage_regen',
                stageKey: dto.stage_key,
                notes: `人工重写章节 ${dto.stage_key}`,
              })
            }

            return {
              taskId: task.id,
              html: data.html ?? '',
              status: data.status ?? 'degraded',
              retries: data.retries ?? 0,
              error: ok ? null : (data.error ?? '重新生成失败'),
              model: res.data.model ?? null,
              provider: res.data.provider ?? null,
              latencyMs: res.duration_ms ?? Date.now() - start,
            }
          } catch (e) {
            await this.progress.fail(task.id, e)
            throw e
          }
        }

        async compare(dto: {
          keyword: string
          outline: OutlineDraft
          context_chunks?: RagChunk[]
          with_rag?: boolean
          project_id?: number
          models: Array<{ provider: string; model: string }>
          task_id?: number
        }) {
          const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault()

          const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'article_compare',
                stage: 'compare',
                inputJson: {
                  keyword: dto.keyword,
                  sections: dto.outline.sections?.length ?? 0,
                  with_rag: !!dto.with_rag,
                  models: dto.models,
                  project_id: project.id,
                },
              })
          try {
            const start = Date.now()
            await this.progress.stage(task.id, 'compare', 10, `对比 ${dto.models.length} 个模型`)
            // 对比前统一检索一次素材,让 A/B 两模型在同一份 RAG 上下文中生成
            const contextChunks = dto.with_rag && (!dto.context_chunks || dto.context_chunks.length === 0)
              ? (await this.searchRagChunks(project, dto.keyword)).chunks
              : (dto.context_chunks ?? [])
            const results: Array<{
              provider: string
              model: string
              html: string
              latencyMs: number
              error?: string
              seo: {
                score: number
                geo: { score: number; checks: unknown[] }
                issues: AuditIssue[]
                suggestions: string[]
              }
            }> = []

            for (const [index, m] of dto.models.entries()) {
              try {
                // 每个模型一档进度:对比是"顺序跑 N 个模型",这里能给出诚实的推进度
                await this.progress.stage(
                  task.id,
                  'compare',
                  Math.round(10 + (70 * index) / Math.max(1, dto.models.length)),
                  `模型 ${index + 1}/${dto.models.length}:${m.provider}/${m.model}`,
                )
                const gen = await this.ai.generateArticle(dto.keyword, dto.outline, contextChunks, m.provider, m.model)
                const html = (gen.data?.html ?? '') as string
                const audit = await this.ai.auditPage({ html, keyword: dto.keyword })
                const data = (audit.data ?? {}) as {
                  score?: number
                  geo?: { score?: number; checks?: unknown[] }
                  issues?: AuditIssue[]
                  suggestions?: string[]
                }
                results.push({
                  provider: m.provider,
                  model: m.model,
                  html,
                  latencyMs: gen.duration_ms ?? 0,
                  seo: {
                    score: data.score ?? 0,
                    geo: { score: data.geo?.score ?? 0, checks: data.geo?.checks ?? [] },
                    issues: data.issues ?? [],
                    suggestions: data.suggestions ?? [],
                  },
                })
              } catch (e) {
                results.push({
                  provider: m.provider,
                  model: m.model,
                  html: '',
                  latencyMs: 0,
                  error: e instanceof Error ? e.message : String(e),
                  seo: { score: 0, geo: { score: 0, checks: [] }, issues: [], suggestions: [] },
                })
              }
            }

            let bestIndex = -1
            results.forEach((r, i) => {
              if (r.error) return
              if (bestIndex < 0) {
                bestIndex = i
                return
              }
              const best = results[bestIndex]
              const better =
                r.seo.score > best.seo.score ||
                (r.seo.score === best.seo.score && r.seo.geo.score > best.seo.geo.score) ||
                (r.seo.score === best.seo.score && r.seo.geo.score === best.seo.geo.score && r.latencyMs < best.latencyMs)
              if (better) bestIndex = i
            })

            await this.progress.finish(
              task.id,
              {
                status: 'completed',
                stage: 'done',
                outputJson: {
                  project_id: project.id,
                  best_index: bestIndex,
                  rag_chunks: contextChunks.length,
                  // html 一并落库:异步对比结束后前端只能从 ai_tasks 取回候选版本,
                  // 否则「预览 / 采用此版本」两个按钮都没有内容可用(同步路径不读这里)。
                  results: results.map((r) => ({
                    provider: r.provider,
                    model: r.model,
                    error: r.error ?? null,
                    seo_score: r.seo.score,
                    geo_score: r.seo.geo.score,
                    latency_ms: r.latencyMs,
                    html_chars: r.html.length,
                    html: r.html,
                    seo: r.seo,
                  })),
                } as any,
                durationMs: Date.now() - start,
              },
              `已完成 ${results.filter((r) => !r.error).length}/${results.length} 个模型对比`,
            )

            return { taskId: task.id, projectId: project.id, results, bestIndex }
          } catch (e) {
            await this.progress.fail(task.id, e)
            throw e
          }
        }

        async pick(dto: {
          project_id?: number
          keyword: string
          outline: OutlineDraft
          provider: string
          model: string
          html: string
          // 人工挑版本时正文来自「对比/增强」的产物,后端拿不到当时的检索命中数,
          // 只能由前端把用过的开关带回来 → 可信度记 rag_unverified(证据缺失),
          // 而不是直接扣满「无依据」的分
          with_rag?: boolean
          seo?: {
            score?: number | null
            geo?: { score?: number; checks?: unknown[] }
            issues?: any[]
            suggestions?: string[]
          }
          // 异步入队时由 worker 传入:复用队列里已建好的任务行
          task_id?: number
        }) {
          const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault()

          const title = (dto.outline.title as string) || dto.keyword
          const trust = scoreTrust({
            ragRequested: !!dto.with_rag,
            ragChunks: null,
            fallbackCount: 0,
          })
          const row = await this.articles.save(
            this.articles.create({
              project,
              title,
              contentHtml: dto.html,
              outlineJson: dto.outline,
              // 与 generateArticle 同一口径:低分内容直接进审核队列,而不是停在 draft
              // (否则任务中心的「通过」按钮会因为 draft → approved 非法而 400)
              status: (dto.seo?.score != null && dto.seo.score < 80) ? 'in_review' : 'draft',
              modelProvider: dto.provider,
              modelName: dto.model,
              seoScore: dto.seo?.score ?? null,
              aiGenerated: true,
              confidence: trust.confidence,
              confidenceReasons: trust.reasons as unknown as Array<Record<string, unknown>>,
            }),
          )

          const pendingReview = dto.seo?.score != null && dto.seo.score < 80

          // pick 的终态在这一次写入里就确定了(不存在"跑一半"的中间进度),
          // 所以新建走 createRunning + finish、复用队列行走 finish —— 两者字段完全一致,
          // 且都经过 TaskProgressService,订阅者能收到终态事件。
          const finalTask = {
            status: pendingReview ? 'pending_review' : 'completed',
            stage: pendingReview ? 'seo_check' : 'done',
            outputJson: {
              article_id: row.id,
              title,
              html_chars: dto.html?.length ?? 0,
              seo_score: dto.seo?.score ?? null,
              seo_issue_count: dto.seo?.issues?.length ?? 0,
              confidence: trust.confidence,
              low_confidence: trust.lowConfidence,
              trust_reasons: trust.reasons.map((r) => r.code),
            } as any,
            modelProvider: dto.provider,
            modelName: dto.model,
            finishedAt: new Date(),
          }
          let task: { id: number }
          if (dto.task_id) {
            await this.progress.finish(dto.task_id, finalTask, '已采纳所选版本')
            task = { id: dto.task_id }
          } else {
            const created = await this.progress.createRunning({
              taskType: 'article_pick',
              stage: 'pick',
              inputJson: { keyword: dto.keyword, sections: dto.outline.sections?.length ?? 0, project_id: project.id },
            })
            await this.progress.finish(created.id, finalTask, '已采纳所选版本')
            task = created
          }

          return {
            taskId: task.id,
            pendingReview,
            article: {
              id: row.id,
              title: row.title,
              html: row.contentHtml,
              model: dto.model,
              provider: dto.provider,
              latencyMs: 0,
            },
            seo: {
              score: dto.seo?.score ?? null,
              geo: dto.seo?.geo ?? null,
              issues: dto.seo?.issues ?? [],
              suggestions: dto.seo?.suggestions ?? [],
            },
            trust,
          }
        }

        async geoEnhance(dto: { html: string; url?: string; keyword?: string; provider?: string; model?: string; project_id?: number; task_id?: number }) {
          const project = dto.project_id
            ? await this.projects.findById(dto.project_id)
            : await this.projects.findOrCreateDefault()

          const task = dto.task_id
            ? { id: dto.task_id }
            : await this.progress.createRunning({
                taskType: 'geo_enhance',
                stage: 'llm_call',
                inputJson: { url: dto.url ?? null, keyword: dto.keyword ?? null, html_chars: dto.html?.length ?? 0, provider: dto.provider ?? null, model: dto.model ?? null, project_id: project.id },
              })
          try {
            const start = Date.now()
            // GEO 增强 = 增强前审计 + 模型改写 + 增强后审计,都在 ai-service 内完成,
            // 这里只能给出"开始改写"这一档进度(不假造中间百分比)
            await this.progress.stage(task.id, 'llm_call', 25, '模型改写为 GEO 友好结构')
            const res = await this.ai.enhanceGeo(dto)
            const data = (res.data ?? {}) as {
              html?: string
              changes?: Array<{ type: string; action: string; detail: string }>
              geo_before?: { score?: number; checks?: unknown[] }
              geo_after?: { score?: number; checks?: unknown[] }
              audit_before?: any
              audit_after?: any
            }
            await this.progress.finish(
              task.id,
              {
                status: 'completed',
                stage: 'done',
                outputJson: {
                  // 汇总字段:任务中心/报表直接读,不解析大字段
                  geo_before_score: data.geo_before?.score ?? null,
                  geo_after_score: data.geo_after?.score ?? null,
                  changes: data.changes ?? [],
                  html_chars: (data.html ?? '').length,
                  // 完整产物:同步路径把结果放在 HTTP 响应体里,异步路径只有 ai_tasks
                  // 这一处可回填,少了 html / audit_after 前端就无法预览与「保存为草稿」。
                  // 代价是单行 jsonb 会带上正文(实测一篇 6~20KB);任务中心的输出面板
                  // 已对长字符串做截断,避免整篇 HTML 铺满页面。
                  html: data.html ?? '',
                  geo_before: data.geo_before ?? null,
                  geo_after: data.geo_after ?? null,
                  audit_before: data.audit_before ?? null,
                  audit_after: data.audit_after ?? null,
                  provider: res.data?.provider ?? null,
                  model: res.data?.model ?? null,
                  project_id: project.id,
                  latency_ms: res.duration_ms ?? Date.now() - start,
                } as any,
                durationMs: Date.now() - start,
                traceId: res.trace_id ?? null,
                fallbackCount: res.data?.fallback_count ?? 0,
                modelProvider: res.data?.provider ?? null,
                modelName: res.data?.model ?? null,
              },
              `GEO 分 ${data.geo_before?.score ?? '—'} → ${data.geo_after?.score ?? '—'}`,
            )
            return {
              taskId: task.id,
              html: data.html ?? '',
              changes: data.changes ?? [],
              geoBefore: data.geo_before ?? null,
              geoAfter: data.geo_after ?? null,
              auditBefore: data.audit_before ?? null,
              auditAfter: data.audit_after ?? null,
              model: res.data?.model ?? null,
              provider: res.data?.provider ?? null,
              latencyMs: res.duration_ms ?? Date.now() - start,
            }
          } catch (e) {
            await this.progress.fail(task.id, e)
            throw e
          }
        }

        async ragIndex(dto: { urls: string[]; project_id?: number; task_id?: number }) {
            const project = dto.project_id
              ? await this.projects.findById(dto.project_id)
              : await this.projects.findOrCreateDefault()

            const task = dto.task_id
              ? { id: dto.task_id }
              : await this.progress.createRunning({
                  taskType: 'rag_index',
                  stage: 'crawl',
                  inputJson: { project_id: project.id, urls: dto.urls },
                })
            try {
              const start = Date.now()
              // 抓取+清洗+分块+向量化在 ai-service 内一次完成,网关侧只能给出粗粒度阶段,
              // 不假造中间百分比(进度是给人看的,掺假数字比没有更糟)
              await this.progress.stage(task.id, 'crawl', 10, `抓取并切分 ${dto.urls.length} 个页面`)
              const res = await this.ai.indexRag(project.id, dto.urls)
              const data = (res.data ?? {}) as {
                urls?: number
                indexed_urls?: number
                chunks?: number
                failed?: Array<{ url: string; error: string }>
                model?: string | null
                provider?: string | null
              }
              await this.progress.finish(
                task.id,
                {
                  status: 'completed',
                  stage: 'done',
                  outputJson: {
                    urls: data.urls ?? 0,
                    indexed_urls: data.indexed_urls ?? 0,
                    chunks: data.chunks ?? 0,
                    failed: data.failed ?? [],
                  } as any,
                  durationMs: Date.now() - start,
                  traceId: res.trace_id ?? null,
                  fallbackCount: res.data?.fallback_count ?? 0,
                  modelProvider: data.provider ?? null,
                  modelName: data.model ?? null,
                },
                `入库 ${data.chunks ?? 0} 个分块(成功 ${data.indexed_urls ?? 0} 个页面)`,
              )
              return {
                taskId: task.id,
                projectId: project.id,
                urls: data.urls ?? 0,
                indexedUrls: data.indexed_urls ?? 0,
                chunks: data.chunks ?? 0,
                failed: data.failed ?? [],
                model: data.model ?? null,
                provider: data.provider ?? null,
              }
            } catch (e) {
              await this.progress.fail(task.id, e)
              throw e
            }
          }

        async ragIndexText(dto: { source_name: string; text: string; project_id?: number; task_id?: number }) {
            const project = dto.project_id
              ? await this.projects.findById(dto.project_id)
              : await this.projects.findOrCreateDefault()

            const task = dto.task_id
              ? { id: dto.task_id }
              : await this.progress.createRunning({
                  taskType: 'rag_index',
                  stage: 'embed',
                  inputJson: { project_id: project.id, source_name: dto.source_name, text_len: dto.text.length },
                })
            try {
              const start = Date.now()
              await this.progress.stage(task.id, 'embed', 10, `向量化素材「${dto.source_name}」`)
              const res = await this.ai.indexRagText(project.id, dto.source_name, dto.text)
              const data = (res.data ?? {}) as {
                source_name?: string
                chunks?: number
                failed?: Array<{ source_name: string; error: string }>
                model?: string | null
                provider?: string | null
              }
              await this.progress.finish(
                task.id,
                {
                  status: 'completed',
                  stage: 'done',
                  outputJson: {
                    source_name: data.source_name ?? dto.source_name,
                    chunks: data.chunks ?? 0,
                    failed: data.failed ?? [],
                  } as any,
                  durationMs: Date.now() - start,
                  traceId: res.trace_id ?? null,
                  fallbackCount: res.data?.fallback_count ?? 0,
                  modelProvider: data.provider ?? null,
                  modelName: data.model ?? null,
                },
                `素材「${data.source_name ?? dto.source_name}」已入库 ${data.chunks ?? 0} 个分块`,
              )
              return {
                taskId: task.id,
                projectId: project.id,
                sourceName: data.source_name ?? dto.source_name,
                chunks: data.chunks ?? 0,
                failed: data.failed ?? [],
                model: data.model ?? null,
                provider: data.provider ?? null,
              }
            } catch (e) {
              await this.progress.fail(task.id, e)
              throw e
            }
          }

        async ragList(projectId?: number) {
            const project = projectId
              ? await this.projects.findById(projectId)
              : await this.projects.findOrCreateDefault()
            const res = await this.ai.listRag(project.id)
            const data = (res.data ?? {}) as {
              total_chunks?: number
              sources?: Array<{
                source_url: string
                chunk_count: number
                first_indexed_at?: string | null
                last_indexed_at?: string | null
              }>
            }
            return {
              projectId: project.id,
              totalChunks: data.total_chunks ?? 0,
              sources: data.sources ?? [],
            }
          }

        async ragDeleteSource(dto: { source_url: string; project_id?: number }) {
            const project = dto.project_id
              ? await this.projects.findById(dto.project_id)
              : await this.projects.findOrCreateDefault()
            const res = await this.ai.deleteRagSource(project.id, dto.source_url)
            const data = (res.data ?? {}) as { deleted?: number }
            return {
              projectId: project.id,
              sourceUrl: dto.source_url,
              deleted: data.deleted ?? 0,
            }
          }

        async ragClear(projectId?: number) {
            const project = projectId
              ? await this.projects.findById(projectId)
              : await this.projects.findOrCreateDefault()
            const res = await this.ai.clearRagSources(project.id)
            const data = (res.data ?? {}) as { deleted?: number }
            return {
              projectId: project.id,
              deleted: data.deleted ?? 0,
            }
          }

      }