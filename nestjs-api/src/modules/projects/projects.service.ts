import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Project } from '../../entities'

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

  async findOrCreateDefault(name = '默认项目') {
    const existing = await this.projects.findOne({ where: { name } })
    if (existing) return existing
    return this.create({ name })
  }
}
