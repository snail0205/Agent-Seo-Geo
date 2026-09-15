import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common'
import { Type } from 'class-transformer'
import { IsInt, IsOptional, IsString } from 'class-validator'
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
  }

@Controller('audits')
  export class AuditsController {
    constructor(private readonly audits: AuditsService) {}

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
      return this.audits.run(dto)
    }

    @Post('rewrite')
    rewrite(@Body() dto: RewriteAuditDto) {
      return this.audits.rewrite(dto)
    }
  }