import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common'
import { Type } from 'class-transformer'
import { IsArray, IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator'
import { ToBoolean } from '../../common/to-boolean.decorator'
import { TasksService } from '../tasks/tasks.service'
import { CompetitorsService } from './competitors.service'

export class CreateCompetitorDto {
  @IsString()
  @IsNotEmpty()
  url: string

  @IsOptional()
  @IsString()
  label?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  project_id?: number
}

export class AnalyzeCompetitorDto {
  @IsOptional()
  @IsString()
  keyword?: string

  /** true = 只入队(竞品分析要真实抓取对方页面,PRD 4) */
  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  async?: boolean
}

export class AnalyzeAllDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  project_id?: number

  @IsOptional()
  @IsArray()
  ids?: number[]

  @IsOptional()
  @IsString()
  keyword?: string

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  async?: boolean
}

export class GapAnalysisDto {
  @IsOptional()
  @IsString()
  url?: string

  @IsOptional()
  @IsString()
  html?: string

  @IsOptional()
  @IsString()
  keyword?: string

  @IsOptional()
  @IsArray()
  competitor_ids?: number[]

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  project_id?: number

  @IsOptional()
  @ToBoolean()
  @IsBoolean()
  async?: boolean
}

@Controller('competitors')
export class CompetitorsController {
  constructor(
    private readonly competitors: CompetitorsService,
    private readonly tasks: TasksService,
  ) {}

  private enqueue(taskType: string, dto: Record<string, unknown>, projectId?: number) {
    const { async: _asyncFlag, ...payload } = dto
    return this.tasks.enqueue({ task_type: taskType, payload, project_id: projectId })
  }

  @Get()
  list(@Query('project_id') projectId?: string) {
    return this.competitors.list(projectId ? Number(projectId) : undefined)
  }

  @Get('stats')
  stats(@Query('project_id') projectId?: string) {
    return this.competitors.stats(projectId ? Number(projectId) : undefined)
  }

  @Post()
  create(@Body() dto: CreateCompetitorDto) {
    return this.competitors.create(dto)
  }

  @Post('analyze-all')
  analyzeAll(@Body() dto: AnalyzeAllDto) {
    if (dto.async) return this.enqueue('competitor_analyze_all', { ...dto }, dto.project_id)
    return this.competitors.analyzeAll(dto.project_id, dto.ids, dto.keyword)
  }

  @Post('gap')
  gap(@Body() dto: GapAnalysisDto) {
    if (dto.async) return this.enqueue('competitor_gap', { ...dto }, dto.project_id)
    return this.competitors.gap(dto)
  }

  @Post(':id/analyze')
  async analyze(@Param('id', ParseIntPipe) id: number, @Body() dto: AnalyzeCompetitorDto) {
    // 单条分析也要能异步:抓取对方站点 + 模型提取指标,同步跑会一直占着请求
    if (dto.async) {
      // 项目归属由行反查(顺带在入队前把「竞品不存在」报成 404,而不是入队后才失败)
      const projectId = await this.competitors.projectIdOf(id)
      return this.enqueue('competitor_analyze', { competitor_id: id, keyword: dto.keyword }, projectId)
    }
    return this.competitors.analyze(id, dto.keyword)
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.competitors.remove(id)
  }
}
