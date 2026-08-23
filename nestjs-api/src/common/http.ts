import {
    ArgumentsHost,
    CallHandler,
    Catch,
    ExceptionFilter,
    ExecutionContext,
    HttpException,
    Injectable,
    NestInterceptor,
  } from '@nestjs/common'
  import { randomUUID } from 'crypto'
  import { map, Observable } from 'rxjs'
  import type { NextFunction, Request, Response } from 'express'

  export function traceMiddleware(req: Request, res: Response, next: NextFunction) {
    const r = req as any
    r.traceId = randomUUID().slice(0, 16)
    r.startTs = Date.now()
    res.setHeader('X-Trace-Id', r.traceId)
    next()
  }

  @Injectable()
  export class ResponseInterceptor implements NestInterceptor {
    intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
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
      res.status(status).json({
        status: 'error',
        trace_id: req.traceId || '',
        duration_ms: Date.now() - (req.startTs || Date.now()),
        data: null,
        error: { code: status === 500 ? 'internal_error' : 'api_error', message: message },
      })
    }
  }