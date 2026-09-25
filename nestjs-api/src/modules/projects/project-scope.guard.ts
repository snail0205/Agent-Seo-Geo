import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import { IS_PUBLIC_KEY } from '../../common/auth.decorators'
import type { AuthUser } from '../auth/auth.service'
import { ProjectAccessService } from './project-access.service'

/**
 * 项目归属校验(全局守卫,注册在 AuthGuard 之后 —— 顺序很重要:先有用户,才谈项目权限)。
 *
 * 覆盖范围与已知边界:
 * - 覆盖:请求里带 project_id 的接口(绝大多数写接口与按项目过滤的读接口);
 * - 未覆盖:**不含 project_id 的嵌套资源路由**(如 GET /api/articles/:id),
 *   它们要从资源反查项目,属于下一步工作 —— 当前这类接口仍只做登录校验,
 *   不要误以为已经全量隔离。
 * - body 在 guard 阶段已可用:Express 的 body-parser 是中间件,先于守卫执行。
 */
@Injectable()
export class ProjectScopeGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly access: ProjectAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const target = [context.getHandler(), context.getClass()]
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, target)) return true

    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>()
    const user = req.user
    // 未登录交给 AuthGuard 处理;全局 admin 不受项目限制
    if (!user || user.role === 'admin') return true

    const projectId = this.extractProjectId(req)
    if (projectId == null) return true

    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())
    if (isWrite) await this.access.assertWrite(user, projectId)
    else await this.access.assertRead(user, projectId)
    return true
  }

  private extractProjectId(req: Request): number | null {
    const body = req.body as Record<string, unknown> | undefined
    const query = req.query as Record<string, unknown> | undefined
    const raw = body?.project_id ?? query?.project_id ?? query?.projectId ?? null
    if (raw == null || raw === '') return null
    const n = Number(raw)
    return Number.isFinite(n) ? n : null
  }
}
