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
import { IsBoolean, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator'
import type { Request } from 'express'
import type { AuthUser } from '../auth/auth.service'
import { ProjectAccessService } from '../projects/project-access.service'
import { CmsService } from './cms.service'

type AuthedRequest = Request & { user?: AuthUser }

/** 支持的发布目标类型(与 cms-publishers 的实现保持一致) */
const KIND_VALUES = ['internal', 'wordpress', 'webhook']

export class CreateCmsSiteDto {
  @Type(() => Number) @IsInt() project_id: number

  @IsString() @IsNotEmpty() @MaxLength(128) name: string

  @IsIn(KIND_VALUES) kind: string

  @IsOptional() @IsString() @MaxLength(512) base_url?: string

  @IsOptional() @IsString() @MaxLength(255) username?: string

  /** 应用密码 / webhook 令牌。仅在写入时传,读接口永远不回传。 */
  @IsOptional() @IsString() @MaxLength(1024) secret?: string

  @IsOptional() @IsIn(['draft', 'publish']) default_status?: string
}

export class UpdateCmsSiteDto {
  @Type(() => Number) @IsInt() project_id: number

  @IsOptional() @IsString() @MaxLength(128) name?: string

  @IsOptional() @IsString() @MaxLength(512) base_url?: string

  @IsOptional() @IsString() @MaxLength(255) username?: string

  @IsOptional() @IsString() @MaxLength(1024) secret?: string

  @IsOptional() @IsIn(['draft', 'publish']) default_status?: string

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
    return this.cms.updateSite(id, dto)
  }

  @Delete('sites/:id')
  async removeSite(
    @Param('id', ParseIntPipe) id: number,
    @Query('project_id') projectId: string,
    @Req() req: AuthedRequest,
  ) {
    const pid = this.requireProjectId(projectId)
    if (req.user) await this.access.assertManage(req.user, pid)
    return this.cms.removeSite(id)
  }

  /** 连接测试:发布前先验证凭证,避免"以为发出去了" */
  @Post('sites/:id/test')
  async testSite(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CmsProjectRefDto,
    @Req() req: AuthedRequest,
  ) {
    if (req.user) await this.access.assertManage(req.user, dto.project_id)
    return this.cms.testSite(id)
  }

  @Post('publish')
  async publish(@Body() dto: PublishArticleDto, @Req() req: AuthedRequest) {
    if (req.user) await this.access.assertWrite(req.user, dto.project_id)
    return this.cms.publishArticle({
      articleId: dto.article_id,
      siteId: dto.site_id,
      status: dto.status,
      slug: dto.slug,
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
    return this.cms.articleRecords(articleId)
  }

  private requireProjectId(raw: string | undefined): number {
    const pid = Number(raw)
    if (!Number.isFinite(pid) || pid <= 0) throw new BadRequestException('缺少 project_id')
    return pid
  }
}
