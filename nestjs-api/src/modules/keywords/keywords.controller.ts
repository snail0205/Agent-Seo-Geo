  import { Body, Controller, Get, Post, Query } from '@nestjs/common'
  import { Type } from 'class-transformer'
  import { IsBoolean, IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from 'class-validator'
  import { ToBoolean } from '../../common/to-boolean.decorator'
  import { TasksService } from '../tasks/tasks.service'
  import { KeywordsService } from './keywords.service'

  export class ExpandDto {
    @IsString()
    @IsNotEmpty()
    seed: string

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(3)
    @Max(30)
    count: number = 10

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    project_id?: number

    /** true = 只入队(模型生成 + SERP 检索通常十几秒,PRD 4) */
    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    async?: boolean
  }

  export class AnalyzeDto {
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    project_id?: number

    @IsOptional()
    @ToBoolean()
    @IsBoolean()
    async?: boolean
  }

  @Controller('keywords')
  export class KeywordsController {
    constructor(
      private readonly keywords: KeywordsService,
      private readonly tasks: TasksService,
    ) {}

    private enqueue(taskType: string, dto: Record<string, unknown>, projectId?: number) {
      const { async: _asyncFlag, ...payload } = dto
      return this.tasks.enqueue({ task_type: taskType, payload, project_id: projectId })
    }

    @Get()
    list(@Query('project_id') projectId?: string) {
      return this.keywords.list(projectId ? Number(projectId) : undefined)
    }

    @Post('expand')
    expand(@Body() dto: ExpandDto) {
      // 关键词扩展是 PRD 2.2 里被点名的长耗时任务(< 15s 目标),异步通道走同一套逻辑
      if (dto.async) return this.enqueue('keyword_expand', { ...dto }, dto.project_id)
      return this.keywords.expand(dto.seed, dto.count, dto.project_id)
    }

    @Post('analyze')
    analyze(@Body() dto: AnalyzeDto) {
      if (dto.async) return this.enqueue('keyword_analyze', { ...dto }, dto.project_id)
      return this.keywords.analyze(dto.project_id)
    }
  }