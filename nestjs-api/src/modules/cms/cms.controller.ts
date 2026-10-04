import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator'
import type { Request } from 'express'
import type { AuthUser } from '../auth/auth.service'
import { ProjectAccessService } from '../projects/project-access.service'
import { CmsService } from './cms.service'

type AuthedRequest = Request & { user?: AuthUser }

/** 支持的发布目标类型(与 cms-publishers 的实现保持一致) */
const KIND_VALUES = ['internal', 'wordpress', 'webhook']
/** AI 披露方式(与 common/ai-disclosure.ts 保持一致) */
const DISCLOSURE_VALUES = ['none', 'meta', 'jsonld', 'visible']

export class CreateCmsSiteDto {
  @Type(() => Number) @IsInt() project_id: number

  @IsString() @IsNotEmpty() @MaxLength(128) name: string

  @IsIn(KIND_VALUES) kind: string

  @IsOptional() @IsString() @MaxLength(512) base_url?: string

  @IsOptional() @IsString() @MaxLength(255) username?: string

  /** 应用密码 / webhook 令牌。仅在写入时传,读接口永远不回传。 */
  @IsOptional() @IsString() @MaxLength(1024) secret?: string

  @IsOptional() @IsIn(['draft', 'publish']) default_status?: string

  /** AI 披露策略:不传按 meta 处理(合规优先) */
  @IsOptional() @IsIn(DISCLOSURE_VALUES) ai_disclosure?: string
}

export class UpdateCmsSiteDto {
  @Type(() => Number) @IsInt() project_id: number

  @IsOptional() @IsString() @MaxLength(128) name?: string

  @IsOptional() @IsString() @MaxLength(512) base_url?: string

  @IsOptional() @IsString() @MaxLength(255) username?: string

  @IsOptional() @IsString() @MaxLength(1024) secret?: string

  @IsOptional() @IsIn(['draft', 'publish']) default_status?: string

  @IsOptional() @IsIn(DISCLOSURE_VALUES) ai_disclosure?: string

  @IsOptional() @IsBoolean() is_active?: boolean
}

export class CmsProjectRefDto {
  @Type(() => Number) @IsInt() project_id: number
}

export class PublishArticleDto {
  @Type(() => Number) @IsInt() project_id: number

  @Type(() => Number) @IsInt() article_id: number

  @Type(() => Number) @IsInt() site_id: number

  @IsOptional() @IsIn(['draft', 'publish']) status?: 'draft' | 'publish'

  @IsOptional() @IsString() @MaxLength(128) slug?: string

  /** 覆盖站点默认披露方式(仅本次发布生效);非 AI 生成的文章不会因此被标注 */
  @IsOptional() @IsIn(DISCLOSURE_VALUES) ai_disclosure?: string

  /** 分类名(远端没有会自动创建);WordPress 单个对象最多挂 100 个 term,这里同样限制 */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(200, { each: true }) categories?: string[]

  /** 标签名(同上) */
  @IsOptional() @IsArray() @ArrayMaxSize(100) @IsString({ each: true }) @MaxLength(200, { each: true }) tags?: string[]

  /** 特色图来源地址:先导入远端媒体库,再设为特色图 */
  @IsOptional() @IsString() @MaxLength(2048) featured_image_url?: string

  /** 特色图 alt 文本(图片缺 alt 是站内审计里的扣分项,手动导入时顺手补上) */
  @IsOptional() @IsString() @MaxLength(512) featured_image_alt?: string
}

export class ImportMediaDto {
  @Type(() => Number) @IsInt() project_id: number

  /** 图片来源地址(必须能被公开访问;内网/本机地址会被出站白名单拒绝) */
  @IsString() @IsNotEmpty() @MaxLength(2048) source_url: string

  @IsOptional() @IsString() @MaxLength(255) filename?: string

  @IsOptional() @IsString() @MaxLength(512) alt_text?: string

  @IsOptional() @IsString() @MaxLength(255) title?: string
}

/**
 * CMS 发布(PRD v2.0)。
 *
 * 权限:站点配置含凭证,读写都要求「项目归属人或全局 admin」(assertManage);
 * 发布动作要求项目写权限(assertWrite)。管理接口之外还有全局 ProjectScopeGuard 兜底。
 */
@Controller('cms')
export class CmsController {
  constructor(
    private readonly cms: CmsService,
    private readonly access: ProjectAccessService,
  ) {}

  @Get('sites')
  async listSites(@Query('project_id') projectId: string, @Req() req: AuthedRequest) {
    const pid = this.requireProjectId(projectId)
    if (req.user) await this.access.assertRead(req.user, pid)
    return this.cms.listSites(pid)
  }

  @Post('sites')
  async createSite(@Body() dto: CreateCmsSiteDto, @Req() req: AuthedRequest) {
    if (req.user) await this.access.assertManage(req.user, dto.project_id)
    return this.cms.createSite(dto.project_id, dto)
  }

  @Patch('sites/:id')
  async updateSite(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCmsSiteDto,
    @Req() req: AuthedRequest,
  ) {
    if (req.user) await this.access.assertManage(req.user, dto.project_id)
    // project_id 必须一并传给 service 做归属过滤:cms 不在 ResourceScopeService 的反查
    // 名单里,守卫无法从 /api/cms/sites/:id 判断真实归属,只能靠这里按项目隔离
    return this.cms.updateSite(id, dto.project_id, dto)
  }

  @Delete('sites/:id')
  async removeSite(
    @Param('id', ParseIntPipe) id: number,
    @Query('project_id') projectId: string,
    @Req() req: AuthedRequest,
  ) {
    const pid = this.requireProjectId(projectId)
    if (req.user) await this.access.assertManage(req.user, pid)
    return this.cms.removeSite(id, pid)
  }

  /** 连接测试:发布前先验证凭证,避免"以为发出去了" */
  @Post('sites/:id/test')
  async testSite(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CmsProjectRefDto,
    @Req() req: AuthedRequest,
  ) {
    if (req.user) await this.access.assertManage(req.user, dto.project_id)
    return this.cms.testSite(id, dto.project_id)
  }

  /** 站点当前的 AI 披露策略:前端选发布目标时回显默认值 */
  @Get('sites/:id/disclosure')
  async siteDisclosure(
    @Param('id', ParseIntPipe) id: number,
    @Query('project_id') projectId: string,
    @Req() req: AuthedRequest,
  ) {
    const pid = this.requireProjectId(projectId)
    if (req.user) await this.access.assertRead(req.user, pid)
    return this.cms.siteDisclosure(id, pid)
  }

  /**
   * 导入图片到远端媒体库(WordPress 的「媒体」)。
   *
   * 与发布同级权限(assertManage):这个动作会往对方站点的媒体库里**写文件**,
   * 而且会由我们发起一次对外请求(用户可控 URL → 必须过 SSRF 白名单),
   * 不是只读操作。
   */
  @Post('sites/:id/media')
  async importMedia(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ImportMediaDto,
    @Req() req: AuthedRequest,
  ) {
    if (req.user) await this.access.assertManage(req.user, dto.project_id)
    return this.cms.importMedia({
      projectId: dto.project_id,
      siteId: id,
      sourceUrl: dto.source_url,
      filename: dto.filename,
      altText: dto.alt_text,
      title: dto.title,
    })
  }

  /** 已导入的媒体清单:用于核对"到底往对方媒体库传了什么" */
  @Get('sites/:id/media')
  async listMedia(
    @Param('id', ParseIntPipe) id: number,
    @Query('project_id') projectId: string,
    @Req() req: AuthedRequest,
  ) {
    const pid = this.requireProjectId(projectId)
    if (req.user) await this.access.assertRead(req.user, pid)
    return this.cms.listMedia(id, pid)
  }

  @Post('publish')
  async publish(@Body() dto: PublishArticleDto, @Req() req: AuthedRequest) {
    if (req.user) await this.access.assertWrite(req.user, dto.project_id)
    return this.cms.publishArticle({
      projectId: dto.project_id,
      articleId: dto.article_id,
      siteId: dto.site_id,
      status: dto.status,
      slug: dto.slug,
      ai_disclosure: dto.ai_disclosure,
      categories: dto.categories,
      tags: dto.tags,
      featured_image_url: dto.featured_image_url,
      featured_image_alt: dto.featured_image_alt,
    })
  }

  @Get('records')
  async records(@Query('project_id') projectId: string, @Query('limit') limit: string, @Req() req: AuthedRequest) {
    const pid = this.requireProjectId(projectId)
    if (req.user) await this.access.assertRead(req.user, pid)
    return this.cms.projectRecords(pid, limit ? Number(limit) : 50)
  }

  @Get('records/article/:articleId')
  async articleRecords(
    @Param('articleId', ParseIntPipe) articleId: number,
    @Query('project_id') projectId: string,
    @Req() req: AuthedRequest,
  ) {
    const pid = this.requireProjectId(projectId)
    if (req.user) await this.access.assertRead(req.user, pid)
    return this.cms.articleRecords(articleId, pid)
  }

  private requireProjectId(raw: string | undefined): number {
    const pid = Number(raw)
    if (!Number.isFinite(pid) || pid <= 0) throw new BadRequestException('缺少 project_id')
    return pid
  }
}
