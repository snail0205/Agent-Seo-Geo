import { SetMetadata } from '@nestjs/common'

export const IS_PUBLIC_KEY = 'isPublic'
export const ROLES_KEY = 'requiredRoles'

/** 免鉴权路由(登录、首次初始化、健康检查) */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true)

/** 限定角色,如 @Roles('admin')。admin 才能碰模型配置(里面有 API Key)与用户管理。 */
export const Roles = (...roles: string[]) => SetMetadata(ROLES_KEY, roles)
