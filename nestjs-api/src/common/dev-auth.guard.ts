import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import type { Request } from 'express'

  @Injectable()
  export class DevAuthGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
      const req = context.switchToHttp().getRequest<Request>()
      const expected = process.env.DEV_AUTH_TOKEN || 'dev-frontend-token'
      const header = req.headers['x-dev-token'] as string | undefined
      // 浏览器 EventSource 无法自定义请求头,SSE 进度流只能退化为查询参数传令牌。
      // 这是开发期网关的权宜之计:换成真实鉴权(JWT/Cookie)后必须移除 query 分支,
      // 否则令牌会留在访问日志与 Referer 里。
      const query = (req.query?.token as string | undefined) ?? undefined
      return header === expected || query === expected
    }
  }
