import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common'
import { Type } from 'class-transformer'
import { IsArray, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator'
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
}

@Controller('competitors')
export class CompetitorsController {
  constructor(private readonly competitors: CompetitorsService) {}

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
    return this.competitors.analyzeAll(dto.project_id, dto.ids, dto.keyword)
  }

  @Post('gap')
  gap(@Body() dto: GapAnalysisDto) {
    return this.competitors.gap(dto)
  }

  @Post(':id/analyze')
  analyze(@Param('id', ParseIntPipe) id: number, @Body() dto: AnalyzeCompetitorDto) {
    return this.competitors.analyze(id, dto.keyword)
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.competitors.remove(id)
  }
}
