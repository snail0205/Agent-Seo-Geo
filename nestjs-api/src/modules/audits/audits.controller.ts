import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Req,
} from '@nestjs/common'
import { Type } from 'class-transformer'
import { IsBoolean, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator'
import type { Request } from 'express'
import { ToBoolean } from '../../common/to-boolean.decorator'
import type { AuthUser } from '../auth/auth.service'
import { ProjectAccessService } from '../projects/project-access.service'
import { TasksService } from '../tasks/tasks.service'
import { AuditsService } from './audits.service'
import { discoverSiteUrls } from './sitemap'

type AuthedRequest = Request & { user?: AuthUser }

export class RunAuditDto {
    @IsOptional()
    @IsString()
    html?: string

    @IsOptional()
    @IsString()
    url?: string

    @IsOptional()
    @IsString()
    keyword?: string

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    project_id?: number

    /** true = 只入队,长页面抓取+审计交给 worker(PRD 4);默认同步返回结果 */
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    async?: boolean
  }

  export class RewriteAuditDto {
      @IsOptional()
      @IsString()
      html?: string

      @IsOptional()
      @IsString()
      url?: string

      @IsOptional()
      @IsString()
      keyword?: string

      @IsOptional()
      @Type(() => Number)
      @IsInt()
      project_id?: number

      @IsOptional()
      @ToBoolean()
      @IsBoolean()
      async?: boolean
  }

export class DiscoverSitemapDto {
  @IsString() @MaxLength(2048) base_url: string

  /** 必填:sitemap 发现是"项目内的动作",ACL 要靠它判定(与审计报告同一归属口径) */
  @Type(() => Number) @IsInt() project_id: number

  /** 最多返回多少条 URL(服务端还有 5000 的硬上限) */
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(5000) limit?: number
}

@Controller('audits')
  export class AuditsController {
    constructor(
      private readonly audits: AuditsService,
      private readonly tasks: TasksService,
      private readonly access: ProjectAccessService,
    ) {}

    /** 长任务异步通道:与同步路径共用 AuditsService,只是换个进程执行(PRD 4) */
    private enqueue(taskType: string, dto: Record<string, unknown>, projectId?: number) {
      const { async: _asyncFlag, ...payload } = dto
      return this.tasks.enqueue({ task_type: taskType, payload, project_id: projectId })
    }

    @Get()
    list(@Query('project_id') projectId?: string) {
      return this.audits.list(projectId ? Number(projectId) : undefined)
    }

    @Get('geo-summary')
    geoSummary(@Query('project_id') projectId?: string) {
      return this.audits.geoSummary(projectId ? Number(projectId) : undefined)
    }

    @Get(':id')
    findOne(@Param('id', ParseIntPipe) id: number) {
      return this.audits.findOne(id)
    }

    @Post()
    run(@Body() dto: RunAuditDto) {
      if (dto.async) return this.enqueue('page_audit', { ...dto }, dto.project_id)
      return this.audits.run(dto)
    }

    /**
     * 从 sitemap 发现站点 URL(站内审计的入口辅助)。
     *
     * 只读动作:读 robots.txt 与 sitemap 文件,不写任何东西,所以权限按 assertRead 判。
     * 但它会**出网**(而且是用户给的站点),所以照走抓取合规:白名单 + robots + 限速 + UA。
     */
    @Post('sitemap')
    async discover(@Body() dto: DiscoverSitemapDto, @Req() req: AuthedRequest) {
      if (req.user) await this.access.assertRead(req.user, dto.project_id)
      try {
        return await discoverSiteUrls(dto.base_url, { limit: dto.limit })
      } catch (e) {
        // 站内审计这条链路的入口是"人工输入一个站点",地址写错是最常见的情况,
        // 必须回 400 + 可读原因,而不是 500
        throw new BadRequestException(e instanceof Error ? e.message : String(e))
      }
    }

    @Post('rewrite')
    rewrite(@Body() dto: RewriteAuditDto) {
      if (dto.async) return this.enqueue('audit_rewrite', { ...dto }, dto.project_id)
      return this.audits.rewrite(dto)
    }
  }