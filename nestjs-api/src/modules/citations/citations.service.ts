import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Citation } from '../../entities'
import { ProjectsService } from '../projects/projects.service'

export const CITATION_SOURCES = ['perplexity', 'chatgpt', 'gemini', 'other'] as const
export const CITATION_STATUSES = ['visible', 'missing'] as const

export interface CreateCitationInput {
  source: string
  query: string
  cited_url?: string
  snippet?: string
  status?: string
  project_id?: number
}

export interface UpdateCitationInput {
  source?: string
  query?: string
  cited_url?: string
  snippet?: string
  status?: string
}

export interface BatchCitationRow {
  source?: string
  query?: string
  cited_url?: string
  snippet?: string
  status?: string
  project_id?: number
}

@Injectable()
export class CitationsService {
  constructor(
    @InjectRepository(Citation) private readonly citations: Repository<Citation>,
    private readonly projects: ProjectsService,
  ) {}

  async list(projectId?: number, source?: string, status?: string, q?: string) {
    const project = projectId
      ? await this.projects.findById(projectId)
      : await this.projects.findOrCreateDefault()

    const qb = this.citations
      .createQueryBuilder('c')
      .where('c.project_id = :pid', { pid: project.id })
    if (source) qb.andWhere('c.source = :source', { source })
    if (status) qb.andWhere('c.status = :status', { status })
    if (q) {
      qb.andWhere('(c.query ILIKE :q OR c.cited_url ILIKE :q OR c.snippet ILIKE :q)', { q: `%${q}%` })
    }
    qb.orderBy('c.id', 'DESC').take(500)
    const rows = await qb.getMany()
    return rows.map((r) => this.toClient(r))
  }

  async stats(projectId?: number) {
    const project = projectId
      ? await this.projects.findById(projectId)
      : await this.projects.findOrCreateDefault()

    const rows = await this.citations.find({ where: { project: { id: project.id } } })

    const bySourceMap = new Map<string, { source: string; total: number; visible: number }>()
    const urlCount = new Map<string, number>()
    let visible = 0
    let missing = 0

    for (const r of rows) {
      const entry = bySourceMap.get(r.source) ?? { source: r.source, total: 0, visible: 0 }
      entry.total++
      if (r.status === 'missing') missing++
      else {
        visible++
        entry.visible++
      }
      bySourceMap.set(r.source, entry)

      const url = (r.citedUrl || '').trim()
      if (url && r.status !== 'missing') urlCount.set(url, (urlCount.get(url) ?? 0) + 1)
    }

    const total = rows.length
    const bySource = [...bySourceMap.values()]
      .map((s) => ({ ...s, rate: s.total ? Math.round((s.visible / s.total) * 100) : 0 }))
      .sort((a, b) => b.total - a.total)
    const topUrls = [...urlCount.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([url, count]) => ({ url, count }))

    return {
      total,
      visible,
      missing,
      visibilityRate: total ? Math.round((visible / total) * 100) : 0,
      bySource,
      topUrls,
    }
  }

  async create(dto: CreateCitationInput) {
    if (!(CITATION_SOURCES as readonly string[]).includes(dto.source)) {
      throw new BadRequestException(`来源无效,应为 ${CITATION_SOURCES.join(' / ')}`)
    }

    if (dto.status && !(CITATION_STATUSES as readonly string[]).includes(dto.status)) {
        throw new BadRequestException(`状态无效,应为 ${CITATION_STATUSES.join(' / ')}`)
    }
    const project = dto.project_id
      ? await this.projects.findById(dto.project_id)
      : await this.projects.findOrCreateDefault()
    const row = this.citations.create({
      project,
      source: dto.source,
      query: dto.query,
      citedUrl: dto.cited_url || null,
      snippet: dto.snippet ?? null,
      status: dto.status || (dto.cited_url ? 'visible' : 'missing'),
      foundAt: new Date(),
    })
    return this.toClient(await this.citations.save(row))
  }

  async batch(rows: BatchCitationRow[], projectId?: number) {
    const created: unknown[] = []
    const failed: Array<{ index: number; error: string }> = []
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]
      try {
        if (!row?.source) throw new Error('缺少来源(source)')
        if (!row?.query?.trim()) throw new Error('缺少查询语句(query)')
        created.push(
          await this.create({
            source: row.source,
            query: row.query.trim(),
            cited_url: row.cited_url || undefined,
            snippet: row.snippet || undefined,
            status: row.status || undefined,
            project_id: row.project_id ?? projectId,
          }),
        )
      } catch (e) {
        failed.push({ index: i, error: e instanceof Error ? e.message : String(e) })
      }
    }
    return { created, failed, total: rows.length }
  }

  async update(id: number, dto: UpdateCitationInput) {
    const row = await this.citations.findOne({ where: { id } })
    if (!row) throw new NotFoundException('引用记录不存在')
    if (dto.source !== undefined) row.source = dto.source
    if (dto.query !== undefined) row.query = dto.query
    if (dto.cited_url !== undefined) row.citedUrl = dto.cited_url || null
    if (dto.snippet !== undefined) row.snippet = dto.snippet
    if (dto.status !== undefined) row.status = dto.status
    return this.toClient(await this.citations.save(row))
  }

  async remove(id: number) {
    const row = await this.citations.findOne({ where: { id } })
    if (!row) throw new NotFoundException('引用记录不存在')
    await this.citations.remove(row)
    return { id }
  }

  private toClient(r: Citation) {
    return {
      id: r.id,
      source: r.source,
      query: r.query,
      citedUrl: r.citedUrl,
      snippet: r.snippet,
      status: r.status,
      foundAt: r.foundAt,
      createdAt: r.createdAt,
    }
  }
}
