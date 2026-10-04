  import {
      Column,
      CreateDateColumn,
      Entity,
      JoinColumn,
      ManyToOne,
      PrimaryGeneratedColumn,
    } from 'typeorm'

    @Entity('projects')
    export class Project {
      @PrimaryGeneratedColumn()
      id: number

      @Column({ length: 255 })
      name: string

      @Column({ type: 'varchar', length: 255, nullable: true })
      domain: string | null

      @Column({ length: 16, default: 'en' })
      language: string

      /** 项目归属人(PRD 1.1 为多租户预留):建项目的人即 owner;全局 admin 不受限 */
      @Column({
        name: 'owner_id',
        type: 'bigint',
        nullable: true,
        transformer: {
          to: (v: number | null) => v,
          from: (v: string | number | null) => (v == null ? null : Number(v)),
        },
      })
      ownerId: number | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    /**
     * 项目成员(项目级 ACL)。role:
     * - owner : 项目归属人,可改项目设置与成员
     * - editor: 可读写项目数据
     * - viewer: 只读
     * 全局 admin(users.role='admin')不需要成员记录,直接全权。
     */
    @Entity('project_members')
    export class ProjectMember {
      @PrimaryGeneratedColumn()
      id: number

      @Column({
        name: 'project_id',
        type: 'bigint',
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      projectId: number

      @Column({
        name: 'user_id',
        type: 'bigint',
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      userId: number

      @Column({ length: 16, default: 'editor' })
      role: string

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('keywords')
    export class Keyword {
      @PrimaryGeneratedColumn()
      id: number

      @ManyToOne(() => Project, { onDelete: 'CASCADE' })
      @JoinColumn({ name: 'project_id' })
      project: Project

      @Column({ length: 500 })
      keyword: string

      @Column({
        name: 'search_volume',
        type: 'bigint',
        default: 0,
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      searchVolume: number

      @Column({ name: 'kd_score', type: 'int', default: 0 })
      kdScore: number

      @Column({ type: 'varchar', length: 32, nullable: true })
      intent: string | null

      @Column({
        name: 'cluster_id',
        type: 'bigint',
        nullable: true,
        transformer: { to: (v: number | null) => v, from: (v: string | number | null) => (v == null ? null : Number(v)) },
      })
      clusterId: number | null

      @Column({ name: 'cluster_name', type: 'varchar', length: 255, nullable: true })
      clusterName: string | null

      @Column({ name: 'cluster_similarity', type: 'double precision', nullable: true })
      clusterSimilarity: number | null

      @Column({ name: 'priority_score', type: 'int', default: 0 })
      priorityScore: number

      // 关键词来源: 'serp' = 有真实 SERP 依据 / 'model' = 纯模型估算(PRD 7.1)。
      // search_volume 与 kd_score 无论哪种来源都由模型估算,本列只标注是否有 SERP 支撑。
      @Column({ type: 'varchar', length: 16, default: 'model' })
      source: string

      /** 来自 SERP 语料的依据词(命中哪些真实搜索结果的词),用于解释 source 判定 */
      @Column({ name: 'grounded_terms', type: 'jsonb', nullable: true })
      groundedTerms: string[] | null

      @Column({ length: 32, default: 'draft' })
      status: string

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('articles')
      export class Article {
        @PrimaryGeneratedColumn()
        id: number

        @ManyToOne(() => Project, { onDelete: 'CASCADE' })
        @JoinColumn({ name: 'project_id' })
        project: Project

        @ManyToOne(() => Keyword, { onDelete: 'SET NULL' })
        @JoinColumn({ name: 'keyword_id' })
        keyword: Keyword | null

        @Column({ type: 'varchar', length: 500, nullable: true })
        title: string | null

        @Column({ name: 'content_html', type: 'text', nullable: true })
        contentHtml: string | null

        @Column({ name: 'outline_json', type: 'jsonb', nullable: true })
        outlineJson: Record<string, unknown> | null

        @Column({ length: 32, default: 'draft' })
        status: string

        @Column({ name: 'model_provider', type: 'varchar', length: 32, nullable: true })
        modelProvider: string | null

        @Column({ name: 'model_name', type: 'varchar', length: 128, nullable: true })
        modelName: string | null

        @Column({
          name: 'confidence',
          type: 'numeric',
          precision: 5,
          scale: 2,
          nullable: true,
          transformer: { to: (v: number | null) => v, from: (v: string | null) => (v == null ? null : Number(v)) },
        })
        confidence: number | null

        @Column({ name: 'seo_score', type: 'int', nullable: true })
        seoScore: number | null

        /**
         * 内容是否由模型生成(PRD 11 合规:内容结果需支持 AI 辅助标记)。
         * 人工从零手写/导入的内容为 false,模型参与过的一律 true。
         */
        @Column({ name: 'ai_generated', type: 'boolean', default: false })
        aiGenerated: boolean

        /** 已经注入到对外产物里的披露方式快照: none | meta | jsonld | visible */
        @Column({ name: 'ai_disclosure', type: 'varchar', length: 16, nullable: true })
        aiDisclosure: string | null

        @Column({ name: 'ai_marked_at', type: 'timestamptz', nullable: true })
        aiMarkedAt: Date | null

        /** 低可信度的具体原因 [{code, detail, penalty}],用于文章库展示与报表分组 */
        @Column({ name: 'confidence_reasons', type: 'jsonb', nullable: true })
        confidenceReasons: Array<Record<string, unknown>> | null

        /** 最近一次人工修正可信度的时间与操作者(审核通过/人工改写/手工设定都会写) */
        @Column({ name: 'confidence_adjusted_at', type: 'timestamptz', nullable: true })
        confidenceAdjustedAt: Date | null

        @Column({ name: 'confidence_adjusted_by', type: 'varchar', length: 255, nullable: true })
        confidenceAdjustedBy: string | null

        @Column({ name: 'review_notes', type: 'text', nullable: true })
        reviewNotes: string | null

        @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
        reviewedAt: Date | null

        @Column({ name: 'published_url', type: 'varchar', length: 2048, nullable: true })
        publishedUrl: string | null

        @Column({ name: 'published_at', type: 'timestamptz', nullable: true })
        publishedAt: Date | null

        @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
        createdAt: Date
      }

    @Entity('ai_tasks')
    export class AiTask {
      @PrimaryGeneratedColumn()
      id: number

      @Column({ name: 'task_type', length: 64 })
      taskType: string

      @Column({ length: 32, default: 'pending' })
      status: string

      @Column({ type: 'varchar', length: 64, nullable: true })
      stage: string | null

      @Column({ name: 'input_json', type: 'jsonb', nullable: true })
      inputJson: Record<string, unknown> | null

      @Column({ name: 'output_json', type: 'jsonb', nullable: true })
      outputJson: Record<string, unknown> | null

      @Column({ name: 'error_message', type: 'text', nullable: true })
      errorMessage: string | null

      @Column({ name: 'trace_id', type: 'varchar', length: 64, nullable: true })
      traceId: string | null

      @Column({ name: 'model_provider', type: 'varchar', length: 32, nullable: true })
      modelProvider: string | null

      @Column({ name: 'model_name', type: 'varchar', length: 128, nullable: true })
      modelName: string | null

      @Column({ name: 'duration_ms', type: 'int', nullable: true })
      durationMs: number | null

      @Column({ name: 'fallback_count', type: 'int', default: 0 })
      fallbackCount: number

      // PRD 7.4 阶段进度：0-100 粗粒度百分比，供任务中心进度条使用
      @Column({ type: 'int', default: 0 })
      progress: number

      // 阶段时间线(进入节点的时间与耗时)，PRD 7.4「显示所处节点与耗时」
      @Column({ name: 'stages_json', type: 'jsonb', nullable: true })
      stagesJson: Array<{ stage: string; at: string; progress: number; durationMs: number | null }> | null

      // 异步执行次数(PRD 8.3 模型超时重试：首次 + 重试一次)
      @Column({ type: 'int', default: 0 })
      attempts: number

      @Column({ name: 'updated_at', type: 'timestamptz', nullable: true })
      updatedAt: Date | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date

      @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
      startedAt: Date | null

      @Column({ name: 'finished_at', type: 'timestamptz', nullable: true })
      finishedAt: Date | null
    }

    /**
     * 人工改写留痕。
     *
     * PRD 2.2 把「人工修改比例 <30%」定义为「以正文段落改写比例衡量」,而这需要
     * 事件级数据才能算:只靠 articles 表看不出哪一段被人工重写过。这里记录四类事件:
     * - stage_regen     : 人工针对某个章节重新生成(可定位到 stage_key → 段落)
     * - manual_html     : 人工直接提交整篇正文(无法定位段落,单独统计)
     * - status_reject   : 审核驳回(意味着要返工,作为返工信号单独统计)
     * - confidence_adjust: 人工修正可信度(不计入人工修改比例,只作为合规回溯凭据)
     */
    @Entity('article_revisions')
    export class ArticleRevision {
      @PrimaryGeneratedColumn()
      id: number

      @Column({
        name: 'article_id',
        type: 'bigint',
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      articleId: number

      @Column({
        name: 'project_id',
        type: 'bigint',
        nullable: true,
        transformer: {
          to: (v: number | null) => v,
          from: (v: string | number | null) => (v == null ? null : Number(v)),
        },
      })
      projectId: number | null

      /** stage_regen | manual_html | status_reject | confidence_adjust */
      @Column({ length: 32 })
      kind: string

      @Column({ name: 'stage_key', type: 'varchar', length: 128, nullable: true })
      stageKey: string | null

      /** human | system */
      @Column({ length: 16, default: 'human' })
      source: string

      @Column({ type: 'text', nullable: true })
      notes: string | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('audit_reports')
    export class AuditReport{
      @PrimaryGeneratedColumn()
      id: number

      @ManyToOne(() => Project, { onDelete: 'CASCADE' })
      @JoinColumn({ name: 'project_id' })
      project: Project

      @Column({ type: 'varchar', length: 2048, nullable: true })
      url: string | null

      @Column({ name: 'audit_type', length: 32, default: 'page' })
      auditType: string

      @Column({ name: 'result_json', type: 'jsonb', nullable: true })
      resultJson: Record<string, unknown> | null

      @Column({ type: 'int', default: 0 })
      score: number

      @Column({ name: 'geo_score', type: 'int', nullable: true })
      geoScore: number | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('model_configs')
      export class ModelConfig {
        @PrimaryGeneratedColumn()
        id: number

        @Column({ length: 32 })
        provider: string

        @Column({ name: 'model_name', length: 128 })
        modelName: string

        @Column({ name: 'base_url', type: 'varchar', length: 512, nullable: true })
        baseUrl: string | null

        @Column({ name: 'api_key', type: 'varchar', length: 512, nullable: true })
        apiKey: string | null

        @Column({ length: 32, default: 'chat' })
        capability: string

        @Column({
          name: 'temperature',
          type: 'numeric',
          precision: 4,
          scale: 2,
          default: 0.7,
          transformer: { to: (v: number | null) => v, from: (v: string | null) => (v == null ? null : Number(v)) },
        })
        temperature: number | null

        @Column({ name: 'max_tokens', type: 'int', default: 2048 })
        maxTokens: number

        @Column({ name: 'is_default', type: 'boolean', default: false })
        isDefault: boolean

        @Column({ name: 'is_active', type: 'boolean', default: true })
        isActive: boolean

        @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
        createdAt: Date
}

    @Entity('backlinks')
    export class Backlink {
      @PrimaryGeneratedColumn()
      id: number

      @ManyToOne(() => Project, { onDelete: 'CASCADE' })
      @JoinColumn({ name: 'project_id' })
      project: Project

      @Column({ name: 'source_url', type: 'varchar', length: 2048 })
      sourceUrl: string

      @Column({ name: 'target_url', type: 'varchar', length: 2048 })
      targetUrl: string

      @Column({ name: 'referring_domain', type: 'varchar', length: 255, nullable: true })
      referringDomain: string | null

      @Column({ name: 'anchor_text', type: 'text', nullable: true })
      anchorText: string | null

      @Column({ length: 32, default: 'live' })
      status: string

      @Column({ name: 'first_seen_at', type: 'timestamptz', nullable: true })
      firstSeenAt: Date | null

      @Column({ name: 'last_seen_at', type: 'timestamptz', nullable: true })
      lastSeenAt: Date | null

      @Column({ type: 'text', nullable: true })
      notes: string | null

      @Column({ name: 'last_checked_at', type: 'timestamptz', nullable: true })
      lastCheckedAt: Date | null

      @Column({ name: 'check_result', type: 'varchar', length: 32, nullable: true })
      checkResult: string | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('competitors')
    export class Competitor {
      @PrimaryGeneratedColumn()
      id: number

      @ManyToOne(() => Project, { onDelete: 'CASCADE' })
      @JoinColumn({ name: 'project_id' })
      project: Project

      @Column({ type: 'varchar', length: 2048 })
      url: string

      @Column({ type: 'varchar', length: 255, nullable: true })
      domain: string | null

      @Column({ type: 'varchar', length: 255, nullable: true })
      label: string | null

      @Column({ length: 32, default: 'pending' })
      status: string

      @Column({ name: 'seo_score', type: 'int', nullable: true })
      seoScore: number | null

      @Column({ name: 'geo_score', type: 'int', nullable: true })
      geoScore: number | null

      @Column({ name: 'word_count', type: 'int', nullable: true })
      wordCount: number | null

      @Column({ name: 'h2_count', type: 'int', nullable: true })
      h2Count: number | null

      @Column({ name: 'result_json', type: 'jsonb', nullable: true })
      resultJson: Record<string, unknown> | null

      @Column({ name: 'error_message', type: 'text', nullable: true })
      errorMessage: string | null

      @Column({ name: 'last_analyzed_at', type: 'timestamptz', nullable: true })
      lastAnalyzedAt: Date | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    @Entity('citations')
    export class Citation {
      @PrimaryGeneratedColumn()
      id: number

      @ManyToOne(() => Project, { onDelete: 'CASCADE', nullable: true })
      @JoinColumn({ name: 'project_id' })
      project: Project | null

      @Column({ length: 32 })
      source: string

      @Column({ type: 'text' })
      query: string

      @Column({ name: 'cited_url', type: 'varchar', length: 2048, nullable: true })
      citedUrl: string | null

      @Column({ type: 'text', nullable: true })
      snippet: string | null

      @Column({ length: 32, default: 'visible' })
      status: string

      @Column({ name: 'found_at', type: 'timestamptz', nullable: true })
      foundAt: Date | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    /** 用户(PRD 5.1:NestJS 承担用户/权限;§11 安全) */
    @Entity('users')
    export class User {
      @PrimaryGeneratedColumn()
      id: number

      @Column({ length: 255, unique: true })
      email: string

      /** scrypt 派生值,格式 scrypt$N$r$p$salt$hash(绝不存明文/可逆密文) */
      @Column({ name: 'password_hash', length: 255 })
      passwordHash: string

      @Column({ name: 'display_name', type: 'varchar', length: 128, nullable: true })
      displayName: string | null

      /** admin:可管理用户与模型配置;member:只能做 SEO 业务操作 */
      @Column({ length: 16, default: 'member' })
      role: string

      @Column({ name: 'is_active', type: 'boolean', default: true })
      isActive: boolean

      @Column({ name: 'last_login_at', type: 'timestamptz', nullable: true })
      lastLoginAt: Date | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    /**
     * 会话(数据库里的可吊销令牌)。
     *
     * 选 DB 会话而不是 JWT:①登出/改密能立即失效(无状态 token 做不到);
     * ②SSE 只能靠 Cookie 自动携带,而 Cookie 天然需要服务端可查的状态。
     * 表里只存 token 的 sha256 —— 库被拖走也不能直接拿去登录。
     */
    @Entity('sessions')
    export class Session {
      @PrimaryGeneratedColumn()
      id: number

      @Column({
        name: 'user_id',
        type: 'bigint',
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      userId: number

      @Column({ name: 'token_hash', length: 64, unique: true })
      tokenHash: string

      @Column({ name: 'expires_at', type: 'timestamptz' })
      expiresAt: Date

      @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
      revokedAt: Date | null

      @Column({ name: 'last_seen_at', type: 'timestamptz', nullable: true })
      lastSeenAt: Date | null

      @Column({ name: 'ip', type: 'varchar', length: 64, nullable: true })
      ip: string | null

      @Column({ name: 'user_agent', type: 'varchar', length: 255, nullable: true })
      userAgent: string | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    /**
     * CMS 发布目标(PRD v2.0「CMS 发布」/ 5.1「CMS 集成」)。
     *
     * 配置放数据库而不是硬编码,理由同 model_configs:同一套代码要能对接不同站点。
     * secret_cipher 存加密后的应用密码/令牌(见 common/secret-box.ts),
     * 接口永远不会把它回传给前端。
     */
    @Entity('cms_sites')
    export class CmsSite {
      @PrimaryGeneratedColumn()
      id: number

      @Column({
        name: 'project_id',
        type: 'bigint',
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      projectId: number

      @Column({ length: 128 })
      name: string

      /** wordpress | webhook | internal */
      @Column({ length: 32 })
      kind: string

      /** wordpress: 站点根地址;webhook: 接收地址;internal: 可空 */
      @Column({ name: 'base_url', type: 'varchar', length: 512, nullable: true })
      baseUrl: string | null

      @Column({ type: 'varchar', length: 255, nullable: true })
      username: string | null

      /** 加密后的密钥(enc:v1:...)或标记为明文的 plain:... */
      @Column({ name: 'secret_cipher', type: 'varchar', length: 2048, nullable: true })
      secretCipher: string | null

      /** 默认发布状态: draft | publish */
      @Column({ name: 'default_status', length: 16, default: 'draft' })
      defaultStatus: string

      /** 该站点的 AI 披露策略(PRD 11 合规): none | meta | jsonld | visible */
      @Column({ name: 'ai_disclosure', length: 16, default: 'meta' })
      aiDisclosure: string

      @Column({ name: 'is_active', type: 'boolean', default: true })
      isActive: boolean

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    /** 发布审计(PRD 11 可观测性):每次发布尝试都留痕,成功失败都能追溯 */
    @Entity('cms_publish_records')
    export class CmsPublishRecord {
      @PrimaryGeneratedColumn()
      id: number

      @Column({
        name: 'project_id',
        type: 'bigint',
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      projectId: number

      @Column({
        name: 'article_id',
        type: 'bigint',
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      articleId: number

      @Column({
        name: 'site_id',
        type: 'bigint',
        nullable: true,
        transformer: {
          to: (v: number | null) => v,
          from: (v: string | number | null) => (v == null ? null : Number(v)),
        },
      })
      siteId: number | null

      @Column({ name: 'site_kind', length: 32 })
      siteKind: string

      @Column({ name: 'remote_id', type: 'varchar', length: 128, nullable: true })
      remoteId: string | null

      @Column({ name: 'remote_url', type: 'varchar', length: 2048, nullable: true })
      remoteUrl: string | null

      /** success | failed */
      @Column({ length: 32 })
      status: string

      @Column({ name: 'error_message', type: 'text', nullable: true })
      errorMessage: string | null

      /** 本次发布实际注入的 AI 披露方式(PRD 11 合规留痕) */
      @Column({ name: 'disclosure', type: 'varchar', length: 16, nullable: true })
      disclosure: string | null

      @Column({ name: 'duration_ms', type: 'int', nullable: true })
      durationMs: number | null

      /** 本次发布带出去的分类/标签(term 名与远端 id):事后要能核对"到底挂了什么" */
      @Column({ name: 'terms_json', type: 'jsonb', nullable: true })
      termsJson: Record<string, unknown> | null

      /** 本次发布设置的特色图在远端媒体库里的 id */
      @Column({ name: 'featured_media_id', type: 'varchar', length: 128, nullable: true })
      featuredMediaId: string | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }

    /**
     * 已导入远端媒体库的图片(CMS 媒体上传)。
     *
     * 为什么要落库去重:文章的封面图是同一个 URL,而"发布"这个动作会被重复执行
     * (重发草稿、改完再发、多语言站点各发一次)。没有这张表,每发一次就往对方
     * 媒体库里塞一张一模一样的图 —— 对方管理员那边看到的是几十张重复图片。
     * (site_id, source_url) 唯一:同一站点同一个来源只上传一次,之后复用 remote_id。
     */
    @Entity('cms_media')
    export class CmsMedia {
      @PrimaryGeneratedColumn()
      id: number

      @Column({
        name: 'project_id',
        type: 'bigint',
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      projectId: number

      @Column({
        name: 'site_id',
        type: 'bigint',
        transformer: { to: (v: number) => v, from: (v: string | number) => Number(v) },
      })
      siteId: number

      /** 图片来源地址(我们这边抓取并上传的那一个) */
      @Column({ name: 'source_url', type: 'varchar', length: 2048 })
      sourceUrl: string

      /** 远端媒体库里的 id 与地址(wordpress: /wp/v2/media/<id>) */
      @Column({ name: 'remote_id', type: 'varchar', length: 128, nullable: true })
      remoteId: string | null

      @Column({ name: 'remote_url', type: 'varchar', length: 2048, nullable: true })
      remoteUrl: string | null

      @Column({ name: 'filename', type: 'varchar', length: 255, nullable: true })
      filename: string | null

      @Column({ name: 'content_type', type: 'varchar', length: 128, nullable: true })
      contentType: string | null

      /** 实际写入的字节数(用于核对"传上去的和抓下来的是不是同一张") */
      @Column({ name: 'bytes', type: 'int', nullable: true })
      bytes: number | null

      /** 远端 alt 文本(PRD 站内审计里"图片 Alt 检测"对应的是同一个质量点) */
      @Column({ name: 'alt_text', type: 'varchar', length: 512, nullable: true })
      altText: string | null

      @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
      createdAt: Date
    }
