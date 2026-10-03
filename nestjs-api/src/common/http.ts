import {
    ArgumentsHost,
    CallHandler,
    Catch,
    ExceptionFilter,
    ExecutionContext,
    HttpException,
    Injectable,
    Logger,
    NestInterceptor,
  } from '@nestjs/common'
  import { Reflector } from '@nestjs/core'
  import { AsyncLocalStorage } from 'async_hooks'
  import { randomUUID } from 'crypto'
  import { map, Observable } from 'rxjs'
  import type { NextFunction, Request, Response } from 'express'
  import { SKIP_RESPONSE_WRAP } from './skip-response-wrap.decorator'

  /**
   * trace_id 的请求级存储。
   *
   * 为什么用 AsyncLocalStorage 而不是把 traceId 一路往下传:出网点在 AiClientService,
   * 它由 Nest 注入、拿不到 Request 对象,而调用链上有 93 个路由处理器。用 ALS 让
   * 「当前请求的 traceId」成为一个隐式的上下文,aiClient 直接读即可,
   * 不需要把参数穿透整个业务层。
   */
  const traceStore = new AsyncLocalStorage<{ traceId: string }>()

  /** 当前异步上下文里的 trace_id(不在请求内时返回 undefined) */
  export function currentTraceId(): string | undefined {
    return traceStore.getStore()?.traceId
  }

  export function traceMiddleware(req: Request, res: Response, next: NextFunction) {
    const r = req as any
    // 入站若已带 X-Trace-Id(网关/压测脚本/上游服务),沿用它才能串起整条链路;
    // 之前无条件新建一个,导致前端拿到的 id 在库里查不到任何一行。
    const incoming = String(req.headers['x-trace-id'] ?? '').trim()
    r.traceId = /^[A-Za-z0-9_-]{8,64}$/.test(incoming) ? incoming : randomUUID().slice(0, 16)
    r.startTs = Date.now()
    res.setHeader('X-Trace-Id', r.traceId)
    traceStore.run({ traceId: r.traceId }, () => next())
  }

  @Injectable()
  export class ResponseInterceptor implements NestInterceptor {
    constructor(private readonly reflector: Reflector) {}

    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
      // SSE 等长连接不包装(见 @SkipResponseWrap)
      const skip = this.reflector.getAllAndOverride<boolean>(SKIP_RESPONSE_WRAP, [
        context.getHandler(),
        context.getClass(),
      ])
      if (skip) return next.handle()

      const req = context.switchToHttp().getRequest() as any
      const start = req.startTs || Date.now()
      return next.handle().pipe(
        map((data) => ({
          status: 'success',
          trace_id: req.traceId || '',
          duration_ms: Date.now() - start,
          data: data ?? null,
          error: null,
        })),
      )
    }
  }

  @Catch()
  @Injectable()
  export class AllExceptionsFilter implements ExceptionFilter {
    private readonly logger = new Logger('ExceptionFilter')

    catch(exception: unknown, host: ArgumentsHost) {
      const ctx = host.switchToHttp()
      const req = ctx.getRequest() as any
      const res = ctx.getResponse<Response>()
      const status = exception instanceof HttpException ? exception.getStatus() : 500
      const message =
        exception instanceof HttpException
          ? typeof exception.getResponse() === 'string'
            ? exception.getResponse()
            : (exception.getResponse() as any)?.message || exception.message
          : '服务内部错误'

      // 必须留痕:此前这个过滤器一个日志调用都没有,非 HttpException 的原始异常被
      // 替换成「服务内部错误」后既不落库也不打印 —— 500 完全无痕、堆栈永久丢失,
      // HTTP 层错误率也无法统计。响应体依旧不回传细节(避免泄露内部信息)。
      const where = `${req.method || '-'} ${req.originalUrl || req.url || '-'}`
      if (status >= 500) {
        this.logger.error(
          `${where} → ${status} trace_id=${req.traceId || '-'}:${exception instanceof Error ? exception.message : String(exception)}`,
          exception instanceof Error ? exception.stack : undefined,
        )
      } else {
        this.logger.warn(`${where} → ${status} trace_id=${req.traceId || '-'}:${String(message)}`)
      }

      res.status(status).json({
        status: 'error',
        trace_id: req.traceId || '',
        duration_ms: Date.now() - (req.startTs || Date.now()),
        data: null,
        error: { code: status === 500 ? 'internal_error' : 'api_error', message: message },
      })
    }
  }