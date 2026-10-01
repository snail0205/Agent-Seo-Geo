import { Controller, Get, Query } from '@nestjs/common'
import { AlertsService } from './alerts.service'

/**
 * 告警出口(PRD 8.3 / 11)。
 *
 * 只读聚合,没有"确认/静音"之类的写操作:当前所有条目都是**从既有事实现算**的,
 * 一旦状态好转告警会自己消失 —— 引入"已确认"状态反而会让它与真实状态脱节。
 * 将来若要做静音,也应该建在独立的确认表上,而不是让告警本身变成可变状态。
 */
@Controller('alerts')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

  @Get()
  list(@Query('project_id') projectId?: string) {
    return this.alerts.list(projectId ? Number(projectId) : undefined)
  }
}
