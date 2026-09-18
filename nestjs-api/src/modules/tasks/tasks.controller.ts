import {
  Body,
  Controller,
  Get,
  MessageEvent,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Sse,
} from '@nestjs/common'
import { IsInt, IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator'
import { Type } from 'class-transformer'
import { Observable } from 'rxjs'
import { TasksService } from './tasks.service'
import { SkipResponseWrap } from '../../common/skip-response-wrap.decorator'
import { TaskEvent } from '../../common/queue.service'

export class EnqueueTaskDto {
  @IsString()
  @IsNotEmpty()
  task_type: string

  // 任务参数不在这里逐个校验:每种任务的 payload 形状不同,worker handler
  // 才是唯一知道契约的地方,网关只做「类型必须支持」这一层判断。
  @IsOptional()
  @IsObject()
  payload?: Record<string, unknown>

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  project_id?: number
}

@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @Get()
  list(
    @Query('status') status?: string,
    @Query('project_id') projectId?: string,
    @Query('limit') limit?: string,
  ) {
    return this.tasks.list({
      status,
      projectId: projectId ? Number(projectId) : undefined,
      limit: limit ? Number(limit) : undefined,
    })
  }

  // 必须声明在 :id 之前,否则 'stats' 会被 ParseIntPipe 当成非法 id 直接 400
  @Get('stats')
  stats() {
    return this.tasks.stats()
  }

  /** 异步入队:PRD 4「长耗时任务统一异步化」的入口 */
  @Post()
  enqueue(@Body() dto: EnqueueTaskDto) {
    return this.tasks.enqueue(dto)
  }

  @Post(':id/cancel')
  cancel(@Param('id', ParseIntPipe) id: number) {
    return this.tasks.cancel(id)
  }

  /**
   * SSE 进度流(PRD 4「前端通过 SSE 获取进度」)。
   *
   * 三处容易踩的点:
   * 1. @SkipResponseWrap —— 否则全局拦截器会把每个事件包成 {status,data,...} 信封;
   * 2. 鉴权走 query token —— 浏览器 EventSource 不能自定义请求头;
   * 3. 终态主动 complete —— 否则页面关了之前连接一直挂着,前端要自己猜何时停止。
   */
  @Sse(':id/stream')
  @SkipResponseWrap()
  stream(@Param('id', ParseIntPipe) id: number): Observable<MessageEvent> {
    return new Observable<MessageEvent>((subscriber) => {
      let unsubscribe: (() => void) | null = null
      let heartbeat: ReturnType<typeof setInterval> | null = null
      let closed = false

      const close = () => {
        if (closed) return
        closed = true
        if (heartbeat) clearInterval(heartbeat)
        heartbeat = null
        const fn = unsubscribe
        unsubscribe = null
        fn?.()
      }

      const push = (event: TaskEvent) => {
        subscriber.next({ type: 'progress', data: event })
        if (this.tasks.isTerminal(event.status)) {
          close()
          subscriber.complete()
        }
      }

      void (async () => {
        try {
          const initial = await this.tasks.initialEvent(id)
          if (closed) return
          if (initial) {
            push(initial)
            if (closed) return
          }
          unsubscribe = await this.tasks.subscribe(id, push)
          if (closed) {
            unsubscribe?.()
            unsubscribe = null
            return
          }
          // 心跳:长任务可能几十秒没有阶段变化,防止中间层把空闲连接掐掉
          heartbeat = setInterval(() => {
            if (!closed) subscriber.next({ type: 'ping', data: { at: Date.now() } })
          }, 15000)
        } catch (e) {
          close()
          subscriber.error(e)
        }
      })()

      return () => close()
    })
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.tasks.findOne(id)
  }
}
