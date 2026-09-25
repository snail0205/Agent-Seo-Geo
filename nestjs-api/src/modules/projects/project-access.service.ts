import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Repository } from 'typeorm'
import { Project, ProjectMember, User } from '../../entities'
import type { AuthUser } from '../auth/auth.service'

export type ProjectRole = 'owner' | 'editor' | 'viewer'

/**
 * 项目级权限(ACL)。
 *
 * 规则(PRD 1.1 多租户预留 / 11 安全):
 * - 全局 admin(users.role='admin'):不受项目限制,视同所有项目的 owner;
 * - member:只能访问自己所属的项目 —— owner_id 是自己,或 project_members 里有记录;
 * - 项目角色:owner(改项目设置/成员)> editor(读写业务数据)> viewer(只读);
 * - **owner_id 为空视为"共享项目"**:这是升级兼容规则(建 ACL 之前创建、且没有管理员可
 *   回填的项目),否则升级后这类项目会没人看得见。新建项目一律写入 owner。
 */
@Injectable()
export class ProjectAccessService {
  constructor(
    @InjectRepository(Project) private readonly projects: Repository<Project>,
    @InjectRepository(ProjectMember) private readonly members: Repository<ProjectMember>,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  private isGlobalAdmin(user?: AuthUser | null): boolean {
    return !!user && user.role === 'admin'
  }

  /** 用户在项目中的有效角色;无任何权限返回 null */
  async roleOf(user: AuthUser, projectId: number): Promise<ProjectRole | null> {
    const project = await this.projects.findOne({ where: { id: projectId } })
    if (!project) return null
    if (this.isGlobalAdmin(user)) return 'owner'
    if (project.ownerId === user.id) return 'owner'
    // 兼容:无归属人的历史项目对所有登录用户开放(新建项目不会走到这里)
    if (project.ownerId == null) return 'editor'
    const member = await this.members.findOne({ where: { projectId, userId: user.id } })
    const role = (member?.role as ProjectRole | undefined) ?? null
    return role
  }

  async canRead(user: AuthUser, projectId: number): Promise<boolean> {
    return (await this.roleOf(user, projectId)) !== null
  }

  async canWrite(user: AuthUser, projectId: number): Promise<boolean> {
    const role = await this.roleOf(user, projectId)
    return role === 'owner' || role === 'editor'
  }

  async assertRead(user: AuthUser, projectId: number): Promise<void> {
    if (!(await this.canRead(user, projectId))) {
      throw new ForbiddenException('没有该项目的访问权限')
    }
  }

  async assertWrite(user: AuthUser, projectId: number): Promise<void> {
    if (!(await this.canWrite(user, projectId))) {
      throw new ForbiddenException('没有该项目的写入权限(需要 editor 或 owner)')
    }
  }

  /** 项目设置与成员管理:仅项目 owner 或全局 admin */
  async assertManage(user: AuthUser, projectId: number): Promise<void> {
    const project = await this.projects.findOne({ where: { id: projectId } })
    if (!project) throw new NotFoundException('项目不存在')
    if (this.isGlobalAdmin(user) || project.ownerId === user.id) return
    const member = await this.members.findOne({ where: { projectId, userId: user.id } })
    if (member?.role === 'owner') return
    throw new ForbiddenException('仅项目归属人或管理员可管理该项目')
  }

  /**
   * 可见项目 id 列表。返回 null 表示「不受限(全局 admin)」,让调用方走全量查询,
   * 避免把成百上千个项目 id 拼进 IN 条件。
   */
  async visibleProjectIds(user: AuthUser): Promise<number[] | null> {
    if (this.isGlobalAdmin(user)) return null
    const owned = await this.projects.find({ where: { ownerId: user.id }, select: ['id'] })
    const shared = await this.projects.find({ where: { ownerId: IsNull() }, select: ['id'] })
    const memberRows = await this.members.find({ where: { userId: user.id }, select: ['projectId'] })
    return [
      ...new Set([...owned.map((p) => p.id), ...shared.map((p) => p.id), ...memberRows.map((m) => m.projectId)]),
    ]
  }

  // ---------- 成员管理 ----------

  async listMembers(projectId: number): Promise<
    Array<{ userId: number; account: string; displayName: string | null; role: ProjectRole; source: string }>
  > {
    const project = await this.projects.findOne({ where: { id: projectId } })
    if (!project) throw new NotFoundException('项目不存在')
    const rows = await this.members.find({ where: { projectId }, order: { id: 'ASC' } })
    const users = rows.length
      ? await this.users.find({ where: { id: In(rows.map((r) => r.userId)) } })
      : []
    const byId = new Map(users.map((u) => [u.id, u]))
    const list = rows
      .filter((r) => byId.has(r.userId))
      .map((r) => ({
        userId: r.userId,
        account: byId.get(r.userId)?.email ?? '',
        displayName: byId.get(r.userId)?.displayName ?? null,
        role: (r.role as ProjectRole) ?? 'editor',
        source: 'member',
      }))
    // owner 单独标注:它由 projects.owner_id 决定,不一定有成员记录
    if (project.ownerId != null) {
      const owner = byId.get(project.ownerId) ?? (await this.users.findOne({ where: { id: project.ownerId } }))
      if (owner) {
        const existing = list.find((x) => x.userId === owner.id)
        if (existing) existing.role = 'owner'
        else
          list.unshift({
            userId: owner.id,
            account: owner.email,
            displayName: owner.displayName,
            role: 'owner',
            source: 'owner',
          })
      }
    }
    return list
  }

  /** 加成员或改角色(幂等)。不允许把 owner 降级 —— 归属人只能在项目里改 owner_id。 */
  async upsertMember(projectId: number, userId: number, role: ProjectRole): Promise<{ userId: number; role: ProjectRole }> {
    const project = await this.projects.findOne({ where: { id: projectId } })
    if (!project) throw new NotFoundException('项目不存在')
    if (project.ownerId === userId) {
      throw new ForbiddenException('该用户是项目归属人,角色不可修改')
    }
    const user = await this.users.findOne({ where: { id: userId } })
    if (!user) throw new NotFoundException('用户不存在')
    const existing = await this.members.findOne({ where: { projectId, userId } })
    if (existing) {
      existing.role = role
      await this.members.save(existing)
    } else {
      await this.members.save(this.members.create({ projectId, userId, role }))
    }
    return { userId, role }
  }

  async removeMember(projectId: number, userId: number): Promise<{ userId: number; removed: boolean }> {
    const project = await this.projects.findOne({ where: { id: projectId } })
    if (!project) throw new NotFoundException('项目不存在')
    if (project.ownerId === userId) {
      throw new ForbiddenException('不能移除项目归属人')
    }
    const res = await this.members.delete({ projectId, userId })
    return { userId, removed: (res.affected ?? 0) > 0 }
  }

  /** 新建项目时把归属人写成 owner 成员,便于成员列表直接展示 */
  async ensureOwnerMember(projectId: number, userId: number): Promise<void> {
    const existing = await this.members.findOne({ where: { projectId, userId } })
    if (!existing) await this.members.save(this.members.create({ projectId, userId, role: 'owner' }))
  }
}
