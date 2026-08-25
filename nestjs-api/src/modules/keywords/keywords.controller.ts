  import { Body, Controller, Get, Post, Query } from '@nestjs/common'
  import { Type } from 'class-transformer'
  import { IsInt, IsNotEmpty, IsOptional, IsString, Max, Min } from 'class-validator'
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
  }

  export class AnalyzeDto {
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    project_id?: number
  }

  @Controller('keywords')
  export class KeywordsController {
    constructor(private readonly keywords: KeywordsService) {}

    @Get()
    list(@Query('project_id') projectId?: string) {
      return this.keywords.list(projectId ? Number(projectId) : undefined)
    }

    @Post('expand')
    expand(@Body() dto: ExpandDto) {
      return this.keywords.expand(dto.seed, dto.count, dto.project_id)
    }

    @Post('analyze')
    analyze(@Body() dto: AnalyzeDto) {
      return this.keywords.analyze(dto.project_id)
    }
  }