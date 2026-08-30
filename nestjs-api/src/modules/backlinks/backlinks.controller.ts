import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common'
  import { Type } from 'class-transformer'
  import { IsArray, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, IsUrl, ValidateNested } from 'class-validator'
  import { BACKLINK_STATUSES, BacklinksService } from './backlinks.service'

  export class CreateBacklinkDto {
    @IsUrl({ require_tld: false })
    @IsNotEmpty()
    source_url: string

    @IsUrl({ require_tld: false })
    @IsNotEmpty()
    target_url: string

    @IsOptional()
    @IsString()
    referring_domain?: string

    @IsOptional()
    @IsString()
    anchor_text?: string

    @IsOptional()
    @IsIn(BACKLINK_STATUSES)
    status?: string

    @IsOptional()
    @IsString()
    notes?: string

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    project_id?: number
  }

  export class BatchRowDto {
    @IsString()
    @IsNotEmpty()
    source_url: string

    @IsString()
    @IsNotEmpty()
    target_url: string

    @IsOptional()
    @IsString()
    referring_domain?: string

    @IsOptional()
    @IsString()
    anchor_text?: string

    @IsOptional()
    @IsString()
    status?: string

    @IsOptional()
    @IsString()
    notes?: string
  }

  export class BatchCreateBacklinkDto {
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => BatchRowDto)
    rows: BatchRowDto[]

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    project_id?: number
  }

  export class CheckBacklinkDto {
    @IsOptional()
    @IsArray()
    @Type(() => Number)
    @IsInt({ each: true })
    ids?: number[]

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    project_id?: number
  }

  export class UpdateBacklinkDto {
    @IsOptional()
    @IsIn(BACKLINK_STATUSES)
    status?: string

    @IsOptional()
    @IsString()
    referring_domain?: string

    @IsOptional()
    @IsString()
    anchor_text?: string

    @IsOptional()
    @IsString()
    notes?: string
  }

  @Controller('backlinks')
  export class BacklinksController {
    constructor(private readonly backlinks: BacklinksService) {}

    @Get()
    list(
      @Query('project_id') projectId?: string,
      @Query('status') status?: string,
      @Query('domain') domain?: string,
      @Query('q') q?: string,
    ) {
      return this.backlinks.list(
        projectId ? Number(projectId) : undefined,
        status || undefined,
        domain || undefined,
        q || undefined,
      )
    }

    @Get('stats')
    stats(@Query('project_id') projectId?: string) {
      return this.backlinks.stats(projectId ? Number(projectId) : undefined)
    }

    @Post()
    create(@Body() dto: CreateBacklinkDto) {
      return this.backlinks.create(dto)
    }

    @Post('batch')
    batch(@Body() dto: BatchCreateBacklinkDto) {
      return this.backlinks.batch(dto.rows, dto.project_id)
    }

    @Post('check')
    check(@Body() dto: CheckBacklinkDto) {
      return this.backlinks.check(dto.ids, dto.project_id)
    }

    @Patch(':id')
    update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateBacklinkDto) {
      return this.backlinks.update(id, dto)
    }

    @Delete(':id')
    remove(@Param('id', ParseIntPipe) id: number) {
      return this.backlinks.remove(id)
    }
  }