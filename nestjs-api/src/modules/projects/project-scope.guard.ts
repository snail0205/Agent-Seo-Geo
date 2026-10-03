import { CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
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
 * 3. 取项目归属:路径能解析出资源(/api/articles/12/submit)时,**资源的真实归属是权威**;
 *    请求里的 project_id(body/query)只允许与它一致。路径解析不出资源时(如 /api/cms/publish、
 *    列表类接口)才以请求里的 project_id 为准;
 * 4. **无项目上下文的业务请求直接拒绝**(/api/auth、/api/projects 除外,它们本身
 *    就是权限体系的入口/出口,由各自 service 做判定)。
 *
 * 第 3 条里「声明值必须与资源真实归属一致」是安全关键,不能退化成「优先信任声明值」:
 * 守卫跑在 body-parser 之后、ValidationPipe 之前,读的是**原始 body**;而
 * ValidationPipe 的 whitelist 会把 DTO 未声明的 project_id 静默剥离,业务层根本看不到它。
 * 若守卫只信声明值,就会出现「带上自己有权限的 project_id 通过校验、却按路径里的 id
 * 去改别人项目的资源」的越权(articles.service.ts 的 assertBodyTarget 注释记录了同一场景,
 * 那里只覆盖了正文生成一条路径,所以这道判断必须下沉到守卫)。
 *
 * 第 4 条同样是刻意的:早先版本里,一个不带 project_id 的请求会被放行,而 reports/overview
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

  /** 请求体/查询串里声明的项目归属(守卫读原始 body,不受 ValidationPipe 剥离影响) */
  private declaredProjectId(req: Request): number | null {
    const body = req.body as Record<string, unknown> | undefined
    const query = req.query as Record<string, unknown> | undefined
    const direct = body?.project_id ?? query?.project_id ?? query?.projectId ?? null
    if (direct == null || direct === '') return null
    const n = Number(direct)
    return Number.isFinite(n) ? n : null
  }

  private async resolveProjectId(req: Request, path: string): Promise<number | null> {
    const declared = this.declaredProjectId(req)
    const target = pathTarget(path)
    const realProjectId = target ? await this.resources.projectIdOf(target.resource, target.id) : null
    const decision = decideProjectId({ declared, realProjectId })
    if (decision.mismatch && target) {
      // 用 404 而不是 403:403 等于告诉调用方「这个 id 存在,但不属于你」,
      // 配合 BIGSERIAL 就是一个可枚举的越权探针。与 assertBodyTarget 的口径一致。
      throw new NotFoundException(`${target.resource} #${target.id} 不存在`)
    }
    return decision.projectId
  }
}

/**
 * 路径里的嵌套资源:/api/<resource>/<id>[/...];资源类型必须支持反查。
 *
 * 导出是为了能被单元测试直接覆盖:这里是 ACL 的第一道解析,
 * 正则写错(例如漏掉 `/api/tasks/12/cancel` 这种带子路径的形式)会静默放行,
 * 而这种错误在端到端校验里不一定碰得到。见 nestjs-api/test/project-scope.test.mjs。
 */
export function pathTarget(path: string): { resource: string; id: number } | null {
  const m = /^\/api\/([a-z-]+)\/(\d+)(?:\/|$)/.exec(path)
  if (!m) return null
  const [, resource, idRaw] = m
  if (!ResourceScopeService.supports(resource)) return null
  return { resource, id: Number(idRaw) }
}

/**
 * ACL 的核心判定 —— 单独抽成纯函数,便于穷举测试。
 *
 * 规则(顺序即语义,不能调换):
 * 1. 路径解析不出资源(列表接口、/api/cms/* 这类由 service 自查的模块)→ 只能用声明值;
 * 2. 资源存在但声明值与真实归属不一致 → **拒绝**(mismatch)。
 *    这就是越权点:守卫读原始 body,而 ValidationPipe 的 whitelist 会把 DTO 未声明的
 *    project_id 静默剥离,业务层看不到它 —— 若这里信任声明值,就会出现
 *    「用自己有权限的 project_id 通过校验,却按路径 id 改别人项目的资源」;
 * 3. 资源不存在(null)→ 按声明值鉴权,把 404 留给业务层(不替代业务错误)。
 */
export function decideProjectId(input: {
  declared: number | null
  realProjectId: number | null
}): { projectId: number | null; mismatch: boolean } {
  const { declared, realProjectId } = input
  if (realProjectId == null) return { projectId: declared, mismatch: false }
  if (declared != null && declared !== realProjectId) return { projectId: null, mismatch: true }
  // 资源真实归属是权威:没声明 project_id 时也按它鉴权(这正是"不带 project_id 就不能越权"的实现)
  return { projectId: realProjectId, mismatch: false }
}
