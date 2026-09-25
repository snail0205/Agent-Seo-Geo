import { Injectable, NotFoundException } from '@nestjs/common'
  import { InjectRepository } from '@nestjs/typeorm'
  import { In, Repository } from 'typeorm'
  import { Project } from '../../entities'
  import type { AuthUser } from '../auth/auth.service'
  import { ProjectAccessService } from './project-access.service'

  export interface UpdateProjectInput {
    name?: string
    domain?: string
    language?: string
  }

  @Injectable()
  export class ProjectsService {
    constructor(
      @InjectRepository(Project) private readonly projects: Repository<Project>,
      private readonly access: ProjectAccessService,
    ) {}

    /**
     * 项目列表。全局 admin 看全部;普通成员只看可见项目(自己的 + 被加入的 + 无归属的共享项目)。
     * 传入 user 是 ACL 的前提:之前这里无参,任何人都能列出所有项目。
     */
    async list(user?: AuthUser) {
      if (!user) return this.projects.find({ order: { id: 'DESC' } })
      const ids = await this.access.visibleProjectIds(user)
      if (ids === null) return this.projects.find({ order: { id: 'DESC' } })
      if (ids.length === 0) return []
      return this.projects.find({ where: { id: In(ids) }, order: { id: 'DESC' } })
    }

    async create(dto: { name: string; domain?: string; language?: string }, user?: AuthUser) {
      const project = this.projects.create({
        name: dto.name,
        domain: dto.domain || null,
        language: dto.language || 'en',
        // 建项目的人即归属人;开发期绕过用户(id=0)不写归属,避免写进不存在的 user_id
        ownerId: user && user.id > 0 ? user.id : null,
      })
      const saved = await this.projects.save(project)
      if (saved.ownerId != null) await this.access.ensureOwnerMember(saved.id, saved.ownerId)
      return saved
    }

    async findById(id: number) {
      const project = await this.projects.findOne({ where: { id } })
      if (!project) throw new NotFoundException('项目不存在')
      return project
    }

    async update(id: number, dto: UpdateProjectInput, user?: AuthUser) {
      const project = await this.projects.findOne({ where: { id } })
      if (!project) throw new NotFoundException('项目不存在')
      if (user) await this.access.assertManage(user, id)
      if (dto.name !== undefined) project.name = dto.name
      if (dto.domain !== undefined) project.domain = dto.domain || null
      if (dto.language !== undefined) project.language = dto.language
      return this.projects.save(project)
    }

    async remove(id: number, user?: AuthUser) {
      const project = await this.projects.findOne({ where: { id } })
      if (!project) throw new NotFoundException('项目不存在')
      if (user) await this.access.assertManage(user, id)
      await this.projects.remove(project)
      return { id }
    }

    /**
     * 业务服务在未指定 project_id 时用的兜底项目。
     * 注意:这条路径拿不到当前用户,因此新建出来的项目没有归属人 —— 按 ACL 规则
     * 「无归属 = 共享项目」处理,不会把使用者挡在门外。
     */
    async findOrCreateDefault(name = '默认项目') {
      const existing = await this.projects.findOne({ where: { name } })
      if (existing) return existing
      return this.create({ name })
    }
  }
