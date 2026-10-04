import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Backlink } from '../../entities'
import { TaskProgressService } from '../../common/task-progress.service'
import { crawlFetch } from '../../common/crawl-policy'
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
      private readonly progress: TaskProgressService,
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

    async check(ids?: number[], projectId?: number, taskId?: number) {
     const project = projectId
          ? await this.projects.findById(projectId)
          : await this.projects.findOrCreateDefault()
        const qb = this.backlinks.createQueryBuilder('b').where('b.project_id = :pid', { pid: project.id })
        if (ids && ids.length > 0) qb.andWhere('b.id IN (:...ids)', { ids })
        const rows = await qb.getMany()

      // 批量外链检查是典型的网络型长任务(每条最多 8s),此前完全没有任务留痕 ——
      // 用户既不知道跑了多久,也不知道有没有跑完
      const task = taskId
        ? { id: taskId }
        : await this.progress.createRunning({
            taskType: 'backlink_check',
            stage: 'check',
            inputJson: { project_id: project.id, ids: ids ?? null, count: rows.length },
          })

      const started = Date.now()
      try {
        await this.progress.stage(task.id, 'check', 5, `准备检查 ${rows.length} 条外链`)
        const results: Array<{ id: number; found: boolean; status: string; checkResult: string; error?: string }> = []
        for (const [index, r] of rows.entries()) {
          await this.progress.stage(
            task.id,
            'check',
            Math.round(5 + (85 * index) / Math.max(1, rows.length)),
            `${index + 1}/${rows.length}:${r.referringDomain ?? r.sourceUrl}`,
          )
          const { live, error, code } = await this.isBacklinkLive(r.sourceUrl, r.targetUrl)
          r.lastCheckedAt = new Date()
          if (live) {
            r.checkResult = 'found'
            if (r.status === 'lost' || r.status === 'pending') r.status = 'live'
          } else if (error) {
            // 按原因分类落库:robots 拒绝 / 超时 / 网络失败 在库里必须能区分开
            r.checkResult = code ?? 'fetch_failed'
          } else {
            r.checkResult = 'not_found'
            if (r.status === 'live' || r.status === 'pending' || r.status === 'nofollow') r.status = 'lost'
          }
          await this.backlinks.save(r)
          results.push({ id: r.id, found: live, status: r.status, checkResult: r.checkResult, ...(error ? { error } : {}) })
        }
        const live = results.filter((x) => x.found).length
        await this.progress.finish(
          task.id,
          {
            status: 'completed',
            stage: 'done',
            outputJson: {
              total: rows.length,
              live,
              lost: results.filter((x) => x.checkResult === 'not_found').length,
              fetchFailed: results.filter((x) => x.checkResult === 'fetch_failed').length,
              // 抓取合规拒绝单独计数:运维需要知道"有多少条根本没去抓,以及为什么"
              crawlDenied: results.filter((x) => x.checkResult === 'crawl_denied').length,
              // 出站白名单拒绝(目标指向内网/本机)也单独计数 —— 这不是"抓不到",
              // 而是"这条来源本身不该被访问",混进 fetch_failed 会看不出区别
              unsafeUrl: results.filter((x) => x.checkResult === 'unsafe_url').length,
              timedOut: results.filter((x) => x.checkResult === 'timeout').length,
            } as any,
            durationMs: Date.now() - started,
          },
          `检查完成:存活 ${live}/${rows.length}`,
        )
        return results
      } catch (e) {
        await this.progress.fail(task.id, e)
        throw e
      }
    }

    /**
     * 判定一条外链是否仍然存活。
     *
     * 返回的 `code` 会被落进 check_result:以前所有失败都写成 'fetch_failed',
     * 于是"被 robots 拒绝"和"网络不通"在库里长得一模一样 —— 而抓取合规的意义
     * 恰恰是能说清为什么没抓。现在按原因分类(仍控制在 VARCHAR(32) 内)。
     */
    private async isBacklinkLive(
      sourceUrl: string,
      targetUrl: string,
    ): Promise<{ live: boolean; error?: string; code?: 'invalid_url' | 'crawl_denied' | 'unsafe_url' | 'timeout' | 'fetch_failed' }> {
      let parsed: URL
      try {
        parsed = new URL(sourceUrl)
      } catch {
        return { live: false, error: '来源 URL 无效', code: 'invalid_url' }
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { live: false, error: '仅支持 http/https 来源', code: 'invalid_url' }
      }
      try {
        // 外链检查同样是"抓别人站点",必须走抓取合规(robots + 按源限速 + 明确 UA)
        const res = await crawlFetch(sourceUrl, { headers: { accept: 'text/html,*/*' } }, 8000)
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
        const message = e instanceof Error ? (e.name === 'AbortError' ? '请求超时' : e.message) : String(e)
        if (e instanceof Error && e.name === 'CrawlDeniedError') return { live: false, error: message, code: 'crawl_denied' }
        // 出站白名单(SSRF)拒绝:来源地址指向内网/本机。与 robots 拒绝分开落库 ——
        // "对方站点不允许"和"这个地址根本不该访问"是两回事,处理方式也不同。
        if (e instanceof Error && e.name === 'UnsafeUrlError') return { live: false, error: message, code: 'unsafe_url' }
        const code = e instanceof Error && e.name === 'AbortError' ? 'timeout' : 'fetch_failed'
        return { live: false, error: message, code }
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