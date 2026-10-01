import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common'
import { Type } from 'class-transformer'
import { IsBoolean, IsInt, IsOptional, IsString } from 'class-validator'
import { ToBoolean } from '../../common/to-boolean.decorator'
import { TasksService } from '../tasks/tasks.service'
import { AuditsService } from './audits.service'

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

@Controller('audits')
  export class AuditsController {
    constructor(
      private readonly audits: AuditsService,
      private readonly tasks: TasksService,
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

    @Post('rewrite')
    rewrite(@Body() dto: RewriteAuditDto) {
      if (dto.async) return this.enqueue('audit_rewrite', { ...dto }, dto.project_id)
      return this.audits.rewrite(dto)
    }
  }