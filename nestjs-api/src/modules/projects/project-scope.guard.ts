import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import type { Request } from 'express'
import { IS_PUBLIC_KEY } from '../../common/auth.decorators'
import type { AuthUser } from '../auth/auth.service'
import { ProjectAccessService } from './project-access.service'
import { ResourceScopeService } from './resource-scope.service'

/**
 * 项目归属校验(全局守卫,注册在 AuthGuard 之后 —— 顺序很重要:先有用户,才谈项目权限)。
 *
 * 判定顺序:
 * 1. @Public 路由跳过;
 * 2. 未登录跳过(AuthGuard 会拦);全局 admin 跳过(不受项目限制);
 * 3. 取项目归属:优先请求里的 project_id(body/query),否则按嵌套资源反查
 *    (/api/articles/12/submit → 反查文章 12 的项目);
 * 4. **无项目上下文的业务请求直接拒绝**(/api/auth、/api/projects 除外,它们本身
 *    就是权限体系的入口/出口,由各自 service 做判定)。
 *
 * 第 4 条是刻意的:早先版本里,一个不带 project_id 的请求会被放行,而 reports/overview
 * 这类接口在没有 project_id 时会退化成默认项目 —— 等于把默认项目的数据泄露给任意成员。
 * 「判定不了就不放行」比「猜一个项目」安全。
 */
@Injectable()
export class ProjectScopeGuard implements CanActivate {
  /** 不需要项目上下文的路径前缀:鉴权入口与项目管理(后者由 service 做 assertManage) */
  private static readonly PROJECT_FREE_PREFIXES = ['/api/auth', '/api/projects']

  constructor(
    private readonly reflector: Reflector,
    private readonly access: ProjectAccessService,
    private readonly resources: ResourceScopeService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const target = [context.getHandler(), context.getClass()]
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, target)) return true

    const req = context.switchToHttp().getRequest<Request & { user?: AuthUser }>()
    const user = req.user
    if (!user || user.role === 'admin') return true

    const path = this.normalizePath(req)
    if (ProjectScopeGuard.PROJECT_FREE_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return true

    const projectId = await this.resolveProjectId(req, path)
    if (projectId == null) {
      throw new ForbiddenException(
        `该请求缺少项目上下文,无法判定权限(普通成员请指定 project_id;路径 ${path})`,
      )
    }

    const isWrite = !['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase())
    if (isWrite) await this.access.assertWrite(user, projectId)
    else await this.access.assertRead(user, projectId)
    return true
  }

  private normalizePath(req: Request): string {
    const raw = req.originalUrl || req.url || req.path || '/'
    const path = raw.split('?')[0].replace(/\/+$/, '')
    return path === '' ? '/' : path
  }

  private async resolveProjectId(req: Request, path: string): Promise<number | null> {
    const body = req.body as Record<string, unknown> | undefined
    const query = req.query as Record<string, unknown> | undefined
    const direct = body?.project_id ?? query?.project_id ?? query?.projectId ?? null
    if (direct != null && direct !== '') {
      const n = Number(direct)
      if (Number.isFinite(n)) return n
    }

    // 嵌套资源:/api/<resource>/<id>[/...]
    const m = /^\/api\/([a-z-]+)\/(\d+)(?:\/|$)/.exec(path)
    if (!m) return null
    const [, resource, idRaw] = m
    if (!ResourceScopeService.supports(resource)) return null
    return this.resources.projectIdOf(resource, Number(idRaw))
  }
}
