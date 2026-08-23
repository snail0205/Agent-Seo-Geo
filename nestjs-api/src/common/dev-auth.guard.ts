import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
  import type { Request } from 'express'

  @Injectable()
  export class DevAuthGuard implements CanActivate {
    canActivate(context: ExecutionContext): boolean {
      const req = context.switchToHttp().getRequest<Request>()
      const expected = process.env.DEV_AUTH_TOKEN || 'dev-frontend-token'
      return (req.headers['x-dev-token'] as string) === expected
    }
  }