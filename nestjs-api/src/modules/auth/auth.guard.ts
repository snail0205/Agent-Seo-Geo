import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import { IS_PUBLIC_KEY, ROLES_KEY } from '../../common/auth.decorators'
import { AuthService, AuthUser, sessionCookieName } from './auth.service'

type AuthedRequest = Request & { user?: AuthUser; sessionToken?: string | null }

function parseCookie(header: string | undefined, name: string): string | null {
  if (!header) return null
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx < 0) continue
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim())
  }
  return null
}

/**
 * 全局鉴权(替换原来的 DevAuthGuard 静态共享令牌)。
 *
 * 令牌来源两种,覆盖浏览器与脚本:
 * - Cookie(httpOnly):浏览器 fetch 与 **EventSource 都会自动携带** —— 这正是之前
 *   SSE 不得不把令牌放进 query 的根本原因,现在可以彻底去掉那个后门;
 * - Authorization: Bearer:脚本 / CI 用。
 *
 * AUTH_DEV_BYPASS=true 时额外接受 X-Dev-Token(默认关闭,仅开发期用):
 * 它的存在是为了不打断既有的 curl/基准脚本,但它是一个真实的绕过口子,
 * 生产环境必须保持关闭,启动时会打警告日志。
 */
@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name)

  constructor(
    private readonly reflector: Reflector,
    private readonly auth: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // 注意:不能用 as const —— Reflector.getAllAndOverride 要求可变数组
    const target = [context.getHandler(), context.getClass()]
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, target)) return true

    const req = context.switchToHttp().getRequest<AuthedRequest>()
    const user = await this.authenticate(req)
    if (!user) throw new UnauthorizedException('未登录或会话已过期')
    req.user = user

    const required = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, target)
    if (required?.length && !required.includes(user.role)) {
      throw new ForbiddenException(`需要 ${required.join(' / ')} 权限`)
    }
    return true
  }

  private async authenticate(req: AuthedRequest): Promise<AuthUser | null> {
    if (process.env.AUTH_DEV_BYPASS === 'true') {
      const expected = process.env.DEV_AUTH_TOKEN || 'dev-frontend-token'
      const headerToken = req.headers['x-dev-token']
      if (typeof headerToken === 'string' && headerToken === expected) {
        return {
          id: 0,
          email: 'dev-bypass@local',
          role: 'admin',
          displayName: '开发模式(绕过登录)',
          devBypass: true,
        }
      }
    }

    const token = this.readToken(req)
    if (!token) return null
    const user = await this.auth.resolveSession(token)
    if (user) req.sessionToken = token
    return user
  }

  private readToken(req: Request): string | null {
    const auth = req.headers['authorization']
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      return auth.slice(7).trim() || null
    }
    return parseCookie(req.headers['cookie'] as string | undefined, sessionCookieName())
  }
}
