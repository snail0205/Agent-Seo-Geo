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

async batch(rows: CreateBacklinkInput[], projectId?: number) {
        const created: unknown[] = []
        const failed: Array<{ index: number; error: string }> = []
        for (let i = 0; i < rows.length; i++) {
          const row = rows[i]
          try {
            if (!row?.source_url || !row?.target_url) throw new Error('缺少来源或目标 URL')
            new URL(row.source_url)
            new URL(row.target_url)
            created.push(
              await this.create({
                source_url: row.source_url,
                target_url: row.target_url,
                referring_domain: row.referring_domain || undefined,
                anchor_text: row.anchor_text || undefined,
                status: row.status || 'live',
                notes: row.notes || undefined,
                project_id: row.project_id ?? projectId,
              }),
            )
          } catch (e) {
            failed.push({ index: i, error: e instanceof Error ? e.message : String(e) })
          }
        }
        return { created, failed, total: rows.length }
      }

    async check(ids?: number[], projectId?: number) {
     const project = projectId
          ? await this.projects.findById(projectId)
          : await this.projects.findOrCreateDefault()
        const qb = this.backlinks.createQueryBuilder('b').where('b.project_id = :pid', { pid: project.id })
        if (ids && ids.length > 0) qb.andWhere('b.id IN (:...ids)', { ids })
        const rows = await qb.getMany()
      const results: Array<{ id: number; found: boolean; status: string; checkResult: string; error?: string }> = []
      for (const r of rows) {
        const { live, error } = await this.isBacklinkLive(r.sourceUrl, r.targetUrl)
        r.lastCheckedAt = new Date()
        if (live) {
          r.checkResult = 'found'
          if (r.status === 'lost' || r.status === 'pending') r.status = 'live'
        } else if (error) {
          r.checkResult = 'fetch_failed'
        } else {
          r.checkResult = 'not_found'
          if (r.status === 'live' || r.status === 'pending' || r.status === 'nofollow') r.status = 'lost'
        }
        await this.backlinks.save(r)
        results.push({ id: r.id, found: live, status: r.status, checkResult: r.checkResult, ...(error ? { error } : {}) })
      }
      return results
    }

    private async isBacklinkLive(sourceUrl: string, targetUrl: string): Promise<{ live: boolean; error?: string }> {
      let parsed: URL
      try {
        parsed = new URL(sourceUrl)
      } catch {
        return { live: false, error: '来源 URL 无效' }
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { live: false, error: '仅支持 http/https 来源' }
      }
      const ctrl = new AbortController()
      const timer = setTimeout(() => ctrl.abort(), 8000)
      try {
        const res = await fetch(sourceUrl, {
          signal: ctrl.signal,
          redirect: 'follow',
          headers: { 'user-agent': 'Mozilla/5.0 (SeoGeo-Agent/1.0)', accept: 'text/html,*/*' },
        })
        const html = await res.text()
        const target = new URL(targetUrl)
        const candidates = new Set<string>()
        const path = target.pathname === '/' ? '' : target.pathname
        candidates.add(targetUrl)
        candidates.add(targetUrl.replace(/\/+$/, ''))
        candidates.add(target.origin + path)
        candidates.add(path)
        candidates.add(path.replace(/\/+$/, '') + '/')
        const live = [...candidates].some((c) => c && html.includes(c))
        return { live }
      } catch (e) {
        return { live: false, error: e instanceof Error ? (e.name === 'AbortError' ? '请求超时' : e.message) : String(e) }
      } finally {
        clearTimeout(timer)
      }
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
        lastCheckedAt: r.lastCheckedAt,
        checkResult: r.checkResult,
        createdAt: r.createdAt,
      }
    }
  }