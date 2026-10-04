import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Article, CmsMedia, CmsPublishRecord, CmsSite } from '../../entities'
import {
  decryptSecret,
  encryptSecret,
  SecretKeyMissingError,
  secretKeyMissingHint,
  secretKeySource,
  secretStorageMode,
} from '../../common/secret-box'
import {
  AI_DISCLOSURE_LABELS,
  injectAiDisclosure,
  LOW_CONFIDENCE_THRESHOLD,
  normalizeAiDisclosure,
} from '../../common/ai-disclosure'
import { crawlFetch } from '../../common/crawl-policy'
import { publisherFor, PUBLISHER_KINDS, type CmsSiteConfig, type MediaUploadInput, type PublishInput } from './cms-publishers'

/** 单张图片的大小上限。8MB 够放一张相机原图,同时挡住"拿我们当图片代理/下载器"的用法 */
const MAX_MEDIA_BYTES = Number(process.env.CMS_MEDIA_MAX_BYTES || 8 * 1024 * 1024)

/**
 * 允许导入的图片类型(按**magic bytes** 判定,不信 Content-Type)。
 *
 * 为什么必须白名单而不是黑名单:上传到 WordPress 媒体库的文件会以站点自己的
 * 域名对外提供,而且管理员在后台就能预览 —— SVG 里能塞脚本(存储型 XSS),
 * HTML/JS 更不用说。WordPress 自身默认禁止 SVG 也是同一个理由。
 */
const MEDIA_TYPES: Array<{ mime: string; ext: string; match: (b: Uint8Array) => boolean }> = [
  { mime: 'image/png', ext: 'png', match: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: 'image/jpeg', ext: 'jpg', match: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    mime: 'image/gif',
    ext: 'gif',
    match: (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38,
  },
  {
    mime: 'image/webp',
    ext: 'webp',
    // RIFF....WEBP
    match: (b) =>
      b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50,
  },
]

/** 人类可读的字节数(上限写 0.25MB 这种反而看不懂,所以按量级选单位) */
function humanBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)}MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)}KB`
  return `${bytes}B`
}

function detectMediaType(bytes: Uint8Array): { mime: string; ext: string } | null {
  const hit = MEDIA_TYPES.find((t) => bytes.length >= 12 && t.match(bytes))
  return hit ? { mime: hit.mime, ext: hit.ext } : null
}

/** 从 URL / Content-Disposition 里取一个安全的文件名(去掉路径、控制字符,限制长度) */
function safeFilename(candidate: string | null, fallbackExt: string): string {
  const raw = (candidate ?? '').split(/[\\/]/).pop() ?? ''
  const cleaned = raw
    .replace(/[^\w.\-\u4e00-\u9fa5]+/g, '-')
    .replace(/^[.\-]+/, '')
    .slice(0, 120)
  if (!cleaned) return `image-${Date.now()}.${fallbackExt}`
  return cleaned.includes('.') ? cleaned : `${cleaned}.${fallbackExt}`
}

export interface MediaView {
  id: number
  siteId: number
  projectId: number
  sourceUrl: string
  remoteId: string | null
  remoteUrl: string | null
  filename: string | null
  contentType: string | null
  bytes: number | null
  altText: string | null
  createdAt: Date
  /** 是否复用了此前上传的结果(同站点同来源只上传一次) */
  reused: boolean
}

export interface SiteView {
  id: number
  projectId: number
  name: string
  kind: string
  baseUrl: string | null
  username: string | null
  /** 只回传「是否已配置密钥」,绝不回传密钥本身 */
  hasSecret: boolean
  defaultStatus: string
  /** 该站点的 AI 披露策略(none | meta | jsonld | visible) */
  aiDisclosure: string
  isActive: boolean
  createdAt: Date
}

@Injectable()
export class CmsService implements OnModuleInit {
  private readonly logger = new Logger(CmsService.name)

  constructor(
    @InjectRepository(CmsSite) private readonly sites: Repository<CmsSite>,
    @InjectRepository(CmsPublishRecord) private readonly records: Repository<CmsPublishRecord>,
    @InjectRepository(CmsMedia) private readonly media: Repository<CmsMedia>,
    @InjectRepository(Article) private readonly articles: Repository<Article>,
  ) {}

  onModuleInit(): void {
    if (secretStorageMode() === 'plaintext') {
      this.logger.warn(
        `未配置 ${secretKeyMissingHint()}现有明文凭证仍可读取,但新的站点凭证/模型密钥将被拒绝保存。`,
      )
    } else {
      this.logger.log(`凭证加密已启用(密钥来自 ${secretKeySource()})`)
    }
  }

  /**
   * 加密站点凭据。密钥缺失是「服务没配好」而不是「用户输错了」,必须回 503 并带上
   * 可操作的原因;直接让 SecretKeyMissingError 冒泡会被全局过滤器兜成 500,管理员
   * 只看到 internal_error,不知道要去配 SECRET_KEY。与模型配置中心同一处理口径。
   */
  private encryptSecretOrFail(plain: string | null | undefined): string | null {
    try {
      return encryptSecret(plain)
    } catch (e) {
      if (e instanceof SecretKeyMissingError) throw new ServiceUnavailableException(secretKeyMissingHint())
      throw e
    }
  }

  // ---------- 站点管理 ----------

  async listSites(projectId: number): Promise<SiteView[]> {
    const rows = await this.sites.find({ where: { projectId }, order: { id: 'ASC' } })
    return rows.map((r) => this.toView(r))
  }

  async createSite(
    projectId: number,
    dto: {
      name: string
      kind: string
      base_url?: string
      username?: string
      secret?: string
      default_status?: string
      ai_disclosure?: string
    },
  ): Promise<SiteView> {
    this.assertKind(dto.kind)
    const name = (dto.name || '').trim()
    if (!name) throw new BadRequestException('站点名称不能为空')
    if (await this.sites.findOne({ where: { projectId, name } })) {
      throw new ConflictException('同名站点已存在')
    }
    const saved = await this.sites.save(
      this.sites.create({
        projectId,
        name,
        kind: dto.kind,
        baseUrl: dto.base_url?.trim() || null,
        username: dto.username?.trim() || null,
        secretCipher: this.encryptSecretOrFail(dto.secret),
        defaultStatus: dto.default_status === 'publish' ? 'publish' : 'draft',
        // 默认 meta:合规优先,机器可读标记不影响页面渲染
        aiDisclosure: normalizeAiDisclosure(dto.ai_disclosure),
        isActive: true,
      }),
    )
    return this.toView(saved)
  }

  async updateSite(
    id: number,
    projectId: number,
    dto: {
      name?: string
      base_url?: string
      username?: string
      secret?: string
      default_status?: string
      ai_disclosure?: string
      is_active?: boolean
    },
  ): Promise<SiteView> {
    // 按 (id, projectId) 一起查:站点凭证是按项目隔离的资产,跨项目请求必须表现为
    // 「站点不存在」。只按 id 查再补一句 if 很容易在后续新增分支时漏掉,直接收进 where。
    const site = await this.sites.findOne({ where: { id, projectId } })
    if (!site) throw new NotFoundException('站点不存在')
    if (dto.name !== undefined) site.name = dto.name.trim()
    if (dto.base_url !== undefined) site.baseUrl = dto.base_url.trim() || null
    if (dto.username !== undefined) site.username = dto.username.trim() || null
    // 传空字符串表示清空密钥;不传则保持原值(避免前端把掩码回写覆盖真密钥)
    if (dto.secret !== undefined) site.secretCipher = this.encryptSecretOrFail(dto.secret)
    if (dto.default_status !== undefined) site.defaultStatus = dto.default_status === 'publish' ? 'publish' : 'draft'
    if (dto.ai_disclosure !== undefined) site.aiDisclosure = normalizeAiDisclosure(dto.ai_disclosure, site.aiDisclosure as never)
    if (dto.is_active !== undefined) site.isActive = dto.is_active
    return this.toView(await this.sites.save(site))
  }

  async removeSite(id: number, projectId: number): Promise<{ id: number }> {
    const site = await this.sites.findOne({ where: { id, projectId } })
    if (!site) throw new NotFoundException('站点不存在')
    await this.sites.remove(site)
    return { id }
  }

  async testSite(id: number, projectId: number) {
    const site = await this.loadConfig(id, projectId)
    const outcome = await publisherFor(site.kind).test(site)
    this.logger.log(`站点连接测试 #${id}(${site.kind}):${outcome.ok ? '通过' : '失败'} - ${outcome.message}`)
    return { siteId: id, kind: site.kind, ...outcome }
  }

  /** 站点当前的 AI 披露策略(供前端在选择发布目标时回显默认值) */
  async siteDisclosure(id: number, projectId: number): Promise<{ siteId: number; aiDisclosure: string; label: string }> {
    const site = await this.loadConfig(id, projectId)
    const mode = normalizeAiDisclosure(site.aiDisclosure)
    return { siteId: id, aiDisclosure: mode, label: AI_DISCLOSURE_LABELS[mode] }
  }

  // ---------- 媒体(图片导入远端媒体库) ----------

  async listMedia(siteId: number, projectId: number, limit = 50): Promise<MediaView[]> {
    // 站点归属必须先确认:否则带上自己的 project_id 就能读别项目站点的媒体清单
    await this.loadConfig(siteId, projectId)
    const rows = await this.media.find({ where: { siteId, projectId }, order: { id: 'DESC' }, take: Math.min(limit, 200) })
    return rows.map((r) => this.toMediaView(r, false))
  }

  /**
   * 把一张图片从 URL 导入远端媒体库。
   *
   * 这条链路是**用户可控 URL + 出站请求 + 往对方站点写文件**,三道闸门缺一不可:
   * 1) 抓取合规:crawlFetch(出站白名单 SSRF → robots → 按源限速 → 明确 UA);
   * 2) 类型与大小:声明类型不可信,按 magic bytes 判,超限直接拒;
   * 3) 去重:(site_id, source_url) 唯一 —— 重复发布会把对方媒体库塞满重复图片。
   */
  async importMedia(input: {
    projectId: number
    siteId: number
    sourceUrl: string
    filename?: string
    altText?: string
    title?: string
  }): Promise<MediaView> {
    const site = await this.loadConfig(input.siteId, input.projectId)
    const publisher = publisherFor(site.kind)
    if (typeof publisher.uploadMedia !== 'function') {
      throw new BadRequestException(`站点类型「${site.kind}」没有媒体库,无法导入图片(仅 wordpress 支持)`)
    }
    const sourceUrl = input.sourceUrl.trim()
    if (!sourceUrl) throw new BadRequestException('缺少图片来源地址')

    // 去重:同站点同来源已经上传过就直接复用,不再打对方站点
    const existing = await this.media.findOne({ where: { siteId: site.id, sourceUrl } })
    if (existing?.remoteId) {
      this.logger.log(`媒体已存在,复用:站点 #${site.id} ${sourceUrl} → ${existing.remoteUrl}`)
      return this.toMediaView(existing, true)
    }

    const fetched = await this.fetchImageBytes(sourceUrl)
    const detected = detectMediaType(fetched.bytes)
    if (!detected) {
      throw new BadRequestException(
        `图片类型不在白名单内(仅支持 PNG/JPEG/GIF/WebP):${sourceUrl}。` +
          'SVG 与其它类型会被远端站点当作静态资源对外提供,存在存储型 XSS 风险,因此拒绝导入。',
      )
    }
    const filename = safeFilename(input.filename ?? fetched.filenameFromUrl, detected.ext)
    const altText = input.altText?.trim() || null

    const upload: MediaUploadInput = {
      filename,
      contentType: detected.mime,
      bytes: fetched.bytes,
      title: input.title?.trim() || null,
      altText,
    }
    const outcome = await publisher.uploadMedia(site, upload)
    if (!outcome.remoteId) throw new BadGatewayException('远端媒体库没有返回附件 id')

    const saved = await this.media.save(
      this.media.create({
        projectId: input.projectId,
        siteId: site.id,
        sourceUrl,
        remoteId: outcome.remoteId,
        remoteUrl: outcome.remoteUrl,
        filename,
        contentType: detected.mime,
        bytes: fetched.bytes.byteLength,
        altText,
      }),
    )
    this.logger.log(
      `媒体导入成功:站点 #${site.id}(${site.kind}) ${filename} ${fetched.bytes.byteLength}B → ${outcome.remoteUrl}`,
    )
    return this.toMediaView(saved, false)
  }

  /**
   * 抓图片字节。
   *
   * 走 crawlFetch 而不是裸 fetch:这里的 URL 完全由用户给出,而运行时环境里有
   * postgres/redis/ollama 与云元数据地址 —— 不做出站白名单就是现成的 SSRF。
   * 顺带也遵守了 robots 与按源限速(与"抓页面"同一套规矩,不给自己开小灶)。
   */
  private async fetchImageBytes(url: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; filenameFromUrl: string | null }> {
    let res: Response
    try {
      res = await crawlFetch(url, { headers: { Accept: 'image/*,*/*' } }, 20000)
    } catch (e) {
      if (e instanceof Error && (e.name === 'UnsafeUrlError' || e.name === 'CrawlDeniedError')) {
        throw new BadRequestException(`图片来源地址不被允许:${e.message}`)
      }
      throw new BadGatewayException(`图片下载失败:${e instanceof Error ? e.message : String(e)}`)
    }
    if (!res.ok) throw new BadGatewayException(`图片下载失败:HTTP ${res.status}`)

    const declared = res.headers.get('content-length')
    if (declared && Number(declared) > MAX_MEDIA_BYTES) {
      throw new BadRequestException(
        `图片超过大小上限 ${humanBytes(MAX_MEDIA_BYTES)}(对方声明 ${humanBytes(Number(declared))})`,
      )
    }

    const buffer = new Uint8Array(await res.arrayBuffer())
    if (buffer.byteLength === 0) throw new BadGatewayException('图片内容为空')
    if (buffer.byteLength > MAX_MEDIA_BYTES) {
      // content-length 可能缺失或撒谎,读完必须再核一次
      throw new BadRequestException(
        `图片超过大小上限 ${humanBytes(MAX_MEDIA_BYTES)}(实际 ${humanBytes(buffer.byteLength)})`,
      )
    }

    // 文件名优先取 Content-Disposition,否则退回 URL 的最后一段
    const disposition = res.headers.get('content-disposition') ?? ''
    const fromHeader = /filename\*?=(?:UTF-8'')?"?([^\";]+)"?/i.exec(disposition)?.[1] ?? null
    let fromUrl: string | null = null
    try {
      fromUrl = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? '')
    } catch {
      fromUrl = null
    }
    return { bytes: buffer, filenameFromUrl: fromHeader ?? fromUrl }
  }

  private toMediaView(row: CmsMedia, reused: boolean): MediaView {
    return {
      id: row.id,
      siteId: row.siteId,
      projectId: row.projectId,
      sourceUrl: row.sourceUrl,
      remoteId: row.remoteId,
      remoteUrl: row.remoteUrl,
      filename: row.filename,
      contentType: row.contentType,
      bytes: row.bytes,
      altText: row.altText,
      createdAt: row.createdAt,
      reused,
    }
  }

  // ---------- 发布 ----------

  async publishArticle(input: {
    /** 调用方(控制器)鉴权用的项目:文章与站点都必须属于它 */
    projectId: number
    articleId: number
    siteId: number
    status?: 'draft' | 'publish'
    slug?: string
    /** 单次发布的披露方式覆盖(不传则用站点策略);只在文章确实是 AI 生成时生效 */
    ai_disclosure?: string
    /** 分类名(也接受数字 id 字符串):远端不存在时会自动创建 */
    categories?: string[]
    /** 标签名(同上) */
    tags?: string[]
    /** 特色图来源地址:先导入远端媒体库,再设为特色图 */
    featured_image_url?: string
    /** 特色图 alt 文本(同时用于图片的可访问性与 SEO 质量项) */
    featured_image_alt?: string
  }) {
    const article = await this.articles.findOne({
      where: { id: input.articleId },
      relations: { project: true, keyword: true },
    })
    if (!article) throw new NotFoundException('文章不存在')
    if (!article.contentHtml?.trim()) throw new BadRequestException('文章正文为空,不能发布')
    // 与站内发布保持同一道审核闸门:只有审核通过(或已发布)的文章才能对外发布
    if (!['approved', 'published'].includes(article.status)) {
      throw new BadRequestException(`当前状态「${article.status}」不允许发布(需先审核通过)`)
    }

    // 文章自己的归属必须与调用方声明/鉴权用的项目一致;否则 A 项目的成员可以用
    // 自己项目的 project_id 通过守卫,却指名发布 B 项目的文章
    const projectId = article.project?.id ?? null
    if (projectId == null) throw new BadRequestException('文章缺少项目归属,无法发布')
    if (projectId !== input.projectId) throw new NotFoundException(`文章 #${article.id} 不存在`)

    const site = await this.loadConfig(input.siteId, input.projectId)

    // AI 披露(PRD 11 合规)。两条硬规则:
    // 1) 只对「模型参与过生成」的文章标注 —— 给人工写的文章贴 AI 标签是另一种失真;
    // 2) 披露方式由站点策略决定,单次发布可覆盖,但已注入过的内容不重复注入(幂等)。
    const generated = article.aiGenerated === true
    const mode = generated
      ? normalizeAiDisclosure(input.ai_disclosure, normalizeAiDisclosure(site.aiDisclosure))
      : 'none'
    const lowConfidence = article.confidence != null && Number(article.confidence) <= LOW_CONFIDENCE_THRESHOLD
    const disclosure = injectAiDisclosure(article.contentHtml, mode, {
      generatedAt: article.createdAt,
      confidence: article.confidence,
      lowConfidence,
    })

    const outline = (article.outlineJson ?? {}) as Record<string, unknown>

    // 特色图:先把图片导入远端媒体库,拿到媒体 id 再随文章一起发。
    // 放在发文之前是有意的 —— 图片传不上去就整篇不发,免得留下"发出去了但没封面"
    // 的文章(那种状态最难发现,也最难补)。
    let featuredMedia: MediaView | null = null
    if (input.featured_image_url?.trim()) {
      featuredMedia = await this.importMedia({
        projectId: input.projectId,
        siteId: site.id,
        sourceUrl: input.featured_image_url.trim(),
        altText: input.featured_image_alt ?? article.title ?? undefined,
        title: article.title ?? undefined,
      })
    }

    const payload: PublishInput = {
      articleId: article.id,
      title: article.title?.trim() || (article.keyword?.keyword ?? `Article ${article.id}`),
      html: disclosure.html,
      slug: input.slug?.trim() || this.slugify(article.title, article.keyword?.keyword, article.id),
      status: input.status ?? (site.defaultStatus === 'publish' ? 'publish' : 'draft'),
      excerpt: (outline.meta_description as string) ?? null,
      terms: { categories: input.categories ?? [], tags: input.tags ?? [] },
      featuredMediaId: featuredMedia?.remoteId != null ? Number(featuredMedia.remoteId) : null,
      ai: generated
        ? {
            generated: true,
            disclosure: disclosure.applied,
            confidence: article.confidence != null ? Number(article.confidence) : null,
            lowConfidence,
          }
        : null,
    }

    const started = Date.now()
    try {
      const outcome = await publisherFor(site.kind).publish(site, payload)
      const durationMs = Date.now() - started
      const detail = (outcome.detail ?? {}) as Record<string, unknown>
      const termItems = (detail.termItems as Array<{ input: string; id: number; name: string; created: boolean }> | undefined) ?? []

      // 只有真正发布(publish)才改文章状态;推草稿到外部 CMS 时保持本站状态不变
      if (payload.status === 'publish') {
        await this.articles.update(article.id, {
          status: 'published',
          publishedUrl: outcome.remoteUrl ?? null,
          publishedAt: new Date(),
        })
      } else if (outcome.remoteUrl) {
        await this.articles.update(article.id, { publishedUrl: outcome.remoteUrl })
      }
      // 文章上留一份「已注入的披露方式」快照:同一篇文章可能发到多个站点,
      // 这里记录最近一次,完整历史在发布记录里
      if (generated && disclosure.applied !== 'none') {
        await this.articles.update(article.id, {
          aiDisclosure: disclosure.applied,
          aiMarkedAt: new Date(),
        })
      }

      const record = await this.records.save(
        this.records.create({
          projectId,
          articleId: article.id,
          siteId: site.id,
          siteKind: site.kind,
          remoteId: outcome.remoteId,
          remoteUrl: outcome.remoteUrl,
          status: 'success',
          disclosure: generated ? disclosure.applied : null,
          durationMs,
          termsJson: termItems.length > 0 ? { items: termItems } : null,
          featuredMediaId: featuredMedia?.remoteId ?? null,
        }),
      )
      this.logger.log(
        `发布成功:文章 #${article.id} → ${site.kind}#${site.id}(${payload.status})` +
          (generated ? `,AI 披露=${disclosure.applied}${disclosure.markers.length ? ` [${disclosure.markers.join(',')}]` : ''}` : ',非 AI 生成,不标注') +
          (termItems.length > 0 ? `,分类/标签=${termItems.length} 个` : '') +
          (featuredMedia ? `,特色图=${featuredMedia.remoteUrl ?? featuredMedia.remoteId}` : ''),
      )
      return {
        recordId: record.id,
        status: 'success',
        site: { id: site.id, name: site.name, kind: site.kind },
        remoteId: outcome.remoteId,
        remoteUrl: outcome.remoteUrl,
        articleStatus: payload.status === 'publish' ? 'published' : article.status,
        durationMs,
        // 分类/标签与特色图都回传"远端实际挂上了什么",而不是"我们请求挂什么":
        // 用户要核对的是对方站点上的结果
        terms: {
          categories: (detail.categories as number[] | undefined) ?? [],
          tags: (detail.tags as number[] | undefined) ?? [],
          items: termItems,
          created: termItems.filter((t) => t.created).map((t) => t.name),
        },
        featuredMedia: featuredMedia
          ? {
              // 字段名与 /media 接口的 MediaView 保持一致(remoteId),免得前端两处对不上
              remoteId: featuredMedia.remoteId,
              url: featuredMedia.remoteUrl,
              sourceUrl: featuredMedia.sourceUrl,
              reused: featuredMedia.reused,
            }
          : null,
        ai: {
          generated,
          disclosure: generated ? disclosure.applied : 'none',
          disclosureLabel: generated ? AI_DISCLOSURE_LABELS[disclosure.applied] : '非 AI 生成,未标注',
          markers: disclosure.markers,
          alreadyMarked: disclosure.alreadyMarked,
          confidence: article.confidence != null ? Number(article.confidence) : null,
          lowConfidence,
          // 真实站点实测(2026-09-27):WordPress 会把正文原样存下来(管理员有
          // unfiltered_html,标记不会被 wp_kses 吃掉),但正文里的 <meta>/JSON-LD 落在
          // <body> 里,对爬虫没有头部元数据的意义。这一点必须明说,否则用户会以为
          // "已经标记过了",而站点 head 里其实什么都没有。
          note:
            generated && site.kind === 'wordpress' && disclosure.applied !== 'visible' && disclosure.applied !== 'none'
              ? 'WordPress 会把标记写进正文(不进 <head>):如需头部元数据请用主题/插件或 SEO 插件字段;' +
                '要人可读的披露建议选「meta + 正文可见声明」。'
              : null,
        },
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      const durationMs = Date.now() - started
      // 失败也要留痕:发布失败如果只在日志里,用户无从判断"到底发出去没有"
      await this.records.save(
        this.records.create({
          projectId,
          articleId: article.id,
          siteId: site.id,
          siteKind: site.kind,
          status: 'failed',
          errorMessage: message,
          disclosure: generated ? disclosure.applied : null,
          durationMs,
        }),
      )
      this.logger.warn(`发布失败:文章 #${article.id} → ${site.kind}#${site.id}:${message}`)
      throw new BadGatewayException(`发布失败(${site.kind}):${message}`)
    }
  }

  /** 某篇文章的发布留痕。必须先确认文章归属:否则带上自己的 project_id 就能读别人文章的发布历史。 */
  async articleRecords(articleId: number, projectId: number) {
    const article = await this.articles.findOne({ where: { id: articleId }, relations: { project: true } })
    if (!article || article.project?.id !== projectId) throw new NotFoundException(`文章 #${articleId} 不存在`)
    return this.records.find({ where: { articleId }, order: { id: 'DESC' }, take: 50 })
  }

  async projectRecords(projectId: number, limit = 50) {
    return this.records.find({ where: { projectId }, order: { id: 'DESC' }, take: Math.min(limit, 200) })
  }

  // ---------- 内部 ----------

  private assertKind(kind: string): void {
    if (!(PUBLISHER_KINDS as readonly string[]).includes(kind)) {
      throw new BadRequestException(`不支持的站点类型:${kind}(可选 ${PUBLISHER_KINDS.join(' / ')})`)
    }
  }

  /** 取站点并把密钥解密成运行时配置(仅服务端内部使用)。传 projectId 时按项目隔离。 */
  private async loadConfig(id: number, projectId?: number): Promise<CmsSiteConfig & { name: string }> {
    const site = await this.sites.findOne({ where: projectId == null ? { id } : { id, projectId } })
    if (!site) throw new NotFoundException('站点不存在')
    if (!site.isActive) throw new BadRequestException(`站点「${site.name}」已停用`)
    let secret: string | null = null
    try {
      secret = decryptSecret(site.secretCipher)
    } catch (e) {
      // 解密失败通常是换了 CMS_SECRET_KEY:要给出可操作的提示,而不是一个 500
      throw new BadRequestException(
        `站点「${site.name}」凭证无法解密(${e instanceof Error ? e.message : e})。` +
          '请确认 CMS_SECRET_KEY 未变更,或重新填写密钥。',
      )
    }
    return {
      id: site.id,
      name: site.name,
      kind: site.kind,
      baseUrl: site.baseUrl,
      username: site.username,
      secret,
      defaultStatus: site.defaultStatus,
      aiDisclosure: site.aiDisclosure,
    }
  }

  private slugify(title: string | null, keyword: string | null | undefined, id: number): string {
    const source = (title || keyword || '').toLowerCase()
    const slug = source
      .replace(/[^a-z0-9\s-]/g, ' ')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .slice(0, 80)
      .replace(/^-|-$/g, '')
    // 中文标题 slug 化后会变空,退化成稳定可读的 id 形式
    return slug || `article-${id}`
  }

  private toView(row: CmsSite): SiteView {
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      kind: row.kind,
      baseUrl: row.baseUrl,
      username: row.username,
      hasSecret: !!row.secretCipher,
      defaultStatus: row.defaultStatus,
      aiDisclosure: normalizeAiDisclosure(row.aiDisclosure),
      isActive: row.isActive,
      createdAt: row.createdAt,
    }
  }
}
