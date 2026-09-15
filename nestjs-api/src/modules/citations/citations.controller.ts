import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common'
import { Type } from 'class-transformer'
import { IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, ValidateNested } from 'class-validator'
import { CITATION_SOURCES, CITATION_STATUSES, CitationsService } from './citations.service'

export class CreateCitationDto {
  @IsIn(CITATION_SOURCES)
  source: string

  @IsString()
  @IsNotEmpty()
  query: string

  @IsOptional()
  @IsString()
  cited_url?: string

  @IsOptional()
  @IsString()
  snippet?: string

  @IsOptional()
  @IsIn(CITATION_STATUSES)
  status?: string

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  project_id?: number
}

 export class BatchRowDto {
    @IsOptional()
    @IsString()
    source?: string

    @IsOptional()
    @IsString()
    query?: string

    @IsOptional()
    @IsString()
    cited_url?: string

    @IsOptional()
    @IsString()
    snippet?: string

    @IsOptional()
    @IsString()
    status?: string
  }

export class BatchCreateCitationDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BatchRowDto)
  rows: BatchRowDto[]

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  project_id?: number
}

export class UpdateCitationDto {
  @IsOptional()
  @IsIn(CITATION_SOURCES)
  source?: string

  @IsOptional()
  @IsString()
  query?: string

  @IsOptional()
  @IsString()
  cited_url?: string

  @IsOptional()
  @IsString()
  snippet?: string

  @IsOptional()
  @IsIn(CITATION_STATUSES)
  status?: string
}

@Controller('citations')
export class CitationsController {
  constructor(private readonly citations: CitationsService) {}

  @Get()
  list(
    @Query('project_id') projectId?: string,
    @Query('source') source?: string,
    @Query('status') status?: string,
    @Query('q') q?: string,
  ) {
    return this.citations.list(projectId ? Number(projectId) : undefined, source || undefined, status || undefined, q || undefined)
  }

  @Get('stats')
  stats(@Query('project_id') projectId?: string) {
    return this.citations.stats(projectId ? Number(projectId) : undefined)
  }

  @Post()
  create(@Body() dto: CreateCitationDto) {
    return this.citations.create(dto)
  }

  @Post('batch')
  batch(@Body() dto: BatchCreateCitationDto) {
    return this.citations.batch(dto.rows, dto.project_id)
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateCitationDto) {
    return this.citations.update(id, dto)
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number) {
    return this.citations.remove(id)
  }
}
