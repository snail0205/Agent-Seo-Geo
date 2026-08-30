import { Injectable, NotFoundException } from '@nestjs/common'
  import { InjectRepository } from '@nestjs/typeorm'
  import { Repository } from 'typeorm'
  import { Project } from '../../entities'

  export interface UpdateProjectInput {
    name?: string
    domain?: string
    language?: string
  }

  @Injectable()
  export class ProjectsService {
    constructor(@InjectRepository(Project) private readonly projects: Repository<Project>) {}

    list() {
      return this.projects.find({ order: { id: 'DESC' } })
    }

    async create(dto: { name: string; domain?: string; language?: string }) {
      const project = this.projects.create({
        name: dto.name,
        domain: dto.domain || null,
        language: dto.language || 'en',
      })
      return this.projects.save(project)
    }

    async findById(id: number) {
      const project = await this.projects.findOne({ where: { id } })
      if (!project) throw new NotFoundException('项目不存在')
      return project
    }

    async update(id: number, dto: UpdateProjectInput) {
      const project = await this.projects.findOne({ where: { id } })
      if (!project) throw new NotFoundException('项目不存在')
      if (dto.name !== undefined) project.name = dto.name
      if (dto.domain !== undefined) project.domain = dto.domain || null
      if (dto.language !== undefined) project.language = dto.language
      return this.projects.save(project)
    }

    async remove(id: number) {
      const project = await this.projects.findOne({ where: { id } })
      if (!project) throw new NotFoundException('项目不存在')
      await this.projects.remove(project)
      return { id }
    }

    async findOrCreateDefault(name = '默认项目') {
      const existing = await this.projects.findOne({ where: { name } })
      if (existing) return existing
      return this.create({ name })
    }
  }