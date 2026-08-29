import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Backlink } from '../../entities'
import { ProjectsService } from '../projects/projects.service'

export const BACKLINK_STATUSES = ['live', 'nofollow', 'pending', 'lost'] as const
export interface CreateBacklinkInput {
    source_url: string
    target_url: string
    referring_domain?: string
    anchor_text?: string
    status?: string
    notes?: string
    project_id?: number
  }

  export interface UpdateBacklinkInput {
    status?: string
    referring_domain?: string
    anchor_text?: string
    notes?: string
  }

  @Injectable()
  export class BacklinksService {
    constructor(
      @InjectRepository(Backlink) private readonly backlinks: Repository<Backlink>,
      private readonly projects: ProjectsService,
    ) {}

    async list(projectId?: number, status?: string, domain?: string, q?: string) {
      const project = projectId
        ? await this.projects.findById(projectId)
        : await this.projects.findOrCreateDefault()

      const qb = this.backlinks
        .createQueryBuilder('b')
        .where('b.project_id = :pid', { pid: project.id })
      if (status) qb.andWhere('b.status = :status', { status })
      if (domain) qb.andWhere('b.referring_domain ILIKE :domain', { domain: `%${domain}%` })
      if (q) {
        qb.andWhere(
          '(b.source_url ILIKE :q OR b.target_url ILIKE :q OR b.anchor_text ILIKE :q OR b.notes ILIKE :q)',
          { q: `%${q}%` },
        )
      }
      qb.orderBy('b.id', 'DESC').take(500)
      const rows = await qb.getMany()
      return rows.map((r) => this.toClient(r))
    }

    async stats(projectId?: number) {
      const project = projectId
        ? await this.projects.findById(projectId)
        : await this.projects.findOrCreateDefault()

      const rows = await this.backlinks.find({ where: { project: { id: project.id } } })

      const count: Record<string, number> = { live: 0, nofollow: 0, pending: 0, lost: 0 }
      const domainCount = new Map<string, number>()
      const anchorCount = new Map<string, number>()
      for (const r of rows) {
        if (r.status in count) count[r.status]++
        const d = (r.referringDomain || '').trim().toLowerCase()
        if (d) domainCount.set(d, (domainCount.get(d) ?? 0) + 1)
        const a = (r.anchorText || '').trim().toLowerCase()
        if (a) anchorCount.set(a, (anchorCount.get(a) ?? 0) + 1)
      }

      const topDomains = [...domainCount.entries()]
        .sort((x, y) => y[1] - x[1])
        .slice(0, 10)
        .map(([domain, n]) => ({ domain, count: n }))
      const topAnchors = [...anchorCount.entries()]
        .sort((x, y) => y[1] - x[1])
        .slice(0, 10)
        .map(([anchor, n]) => ({ anchor, count: n }))

      return {
        total: rows.length,
        ...count,
        referringDomains: domainCount.size,
        uniqueAnchors: anchorCount.size,
        topDomains,
        topAnchors,
      }
    }

    async create(dto: CreateBacklinkInput) {
      const project = dto.project_id
        ? await this.projects.findById(dto.project_id)
        : await this.projects.findOrCreateDefault()
      const now = new Date()
      const row = this.backlinks.create({
        project,
        sourceUrl: dto.source_url,
        targetUrl: dto.target_url,
        referringDomain: dto.referring_domain || this.extractDomain(dto.source_url),
        anchorText: dto.anchor_text ?? null,
        status: dto.status || 'live',
        firstSeenAt: now,
        lastSeenAt: now,
        notes: dto.notes ?? null,
      })
      return this.toClient(await this.backlinks.save(row))
    }

    async update(id: number, dto: UpdateBacklinkInput) {
      const row = await this.backlinks.findOne({ where: { id } })
      if (!row) throw new NotFoundException('外链不存在')
      if (dto.status) row.status = dto.status
      if (dto.referring_domain !== undefined) row.referringDomain = dto.referring_domain
      if (dto.anchor_text !== undefined) row.anchorText = dto.anchor_text
      if (dto.notes !== undefined) row.notes = dto.notes
      row.lastSeenAt = new Date()
      return this.toClient(await this.backlinks.save(row))
    }

    async remove(id: number) {
      const row = await this.backlinks.findOne({ where: { id } })
      if (!row) throw new NotFoundException('外链不存在')
      await this.backlinks.remove(row)
      return { id }
    }

    private extractDomain(url: string): string | null {
      try {
        return new URL(url).hostname
      } catch {
        return null
      }
    }

    private toClient(r: Backlink) {
      return {
        id: r.id,
        sourceUrl: r.sourceUrl,
        targetUrl: r.targetUrl,
        referringDomain: r.referringDomain,
        anchorText: r.anchorText,
        status: r.status,
        firstSeenAt: r.firstSeenAt,
        lastSeenAt: r.lastSeenAt,
        notes: r.notes,
        createdAt: r.createdAt,
      }
    }
  }