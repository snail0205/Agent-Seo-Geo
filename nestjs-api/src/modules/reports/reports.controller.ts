import { Controller, Get, Query } from '@nestjs/common'
import { ReportsService } from './reports.service'

@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get('overview')
  overview(@Query('project_id') projectId?: string, @Query('days') days?: string) {
    return this.reports.summary(
      projectId ? Number(projectId) : undefined,
      days ? Number(days) : undefined,
    )
  }

  @Get('export')
  export(
    @Query('project_id') projectId?: string,
    @Query('format') format = 'json',
    @Query('days') days?: string,
  ) {
    return this.reports.export(
      projectId ? Number(projectId) : undefined,
      format || 'json',
      days ? Number(days) : undefined,
    )
  }
}
