import { BadGatewayException, Injectable, Logger } from '@nestjs/common'
import { currentTraceId } from './http'

  interface AiResponse {
    status: 'success' | 'error'
    trace_id?: string
    duration_ms?: number
    data: any
    error?: { code: string; message: string } | null
  }

  interface RagChunk {
    source_url: string
    chunk: string
  }

  /**
   * AI 服务客户端(PRD 11「FastAPI 可独立扩容」+ PRD 8.3 失败回退)。
   *
   * AI_SERVICE_URL 支持逗号分隔的多个实例:`http://10.0.0.1:8000,http://10.0.0.2:8000`。
   * 之前只认单个地址,等于"能起多个实例但没人会用"—— 扩容在客户端这一环是断的。
   *
   * 两条刻意的语义:
   * - **轮询**分配请求(而不是总打第一个):多实例才有意义,也便于验证;
   * - **只在"这个实例坏了"时换下一个**:网络错误/超时/5xx/响应不是 JSON 才切换;
   *   业务错误(status=error,例如"模型不可用")说明实例是活的、答案就是失败,
   *   换实例重试只会把同一个错误再问一遍(还可能重复消耗算力)。
   */
  @Injectable()
  export class AiClientService {
    private readonly logger = new Logger(AiClientService.name)
    private readonly baseUrls: string[] = (process.env.AI_SERVICE_URL || 'http://localhost:8000')
      .split(',')
      .map((s) => s.trim().replace(/\/+$/, ''))
      .filter((s) => s.length > 0)
    private readonly token = process.env.INTERNAL_API_TOKEN || 'dev-internal-token'
    /** 轮询游标:每个进程独立,够用且无额外依赖(真要严格均衡该由上游 LB 做) */
    private cursor = 0

    async expandKeywords(seed: string, count: number): Promise<AiResponse> {
      return this.post('/keywords/expand', { seed, count })
    }
    
    async analyzeKeywords(keywords: { keyword: string; intent?: string }[]): Promise<AiResponse> {
      return this.post('/keywords/analyze', { keywords })
    }

    async generateOutline(
      keyword: string,
      intent?: string,
      contextChunks: RagChunk[] = [],
    ): Promise<AiResponse>{
      return this.post('/generate/outline', { keyword, intent, context_chunks: contextChunks })
    }

    async generateArticle(
      keyword: string,
      outline: Record<string, unknown>,
      contextChunks: RagChunk[] = [],
      provider?: string,
      model?: string,
      staged = false,
    ): Promise<AiResponse> {
      return this.post('/generate/article', { keyword, outline, context_chunks: contextChunks, provider, model, staged })
    }

    async regenerateStage(dto: {
      keyword: string
      outline: Record<string, unknown>
      stageKey: string
      contextChunks?: RagChunk[]
      provider?: string
      model?: string
    }): Promise<AiResponse> {
      return this.post('/generate/stage-regen', {
        keyword: dto.keyword,
        outline: dto.outline,
        stage_key: dto.stageKey,
        context_chunks: dto.contextChunks ?? [],
        provider: dto.provider,
        model: dto.model,
      })
    }

    async searchRag(projectId: number, query: string, topK = 6): Promise<AiResponse> {
      return this.post('/rag/search', { project_id: projectId, query, top_k: topK })
    }

    async indexRag(projectId: number, urls: string[]): Promise<AiResponse> {
      return this.post('/rag/index', { project_id: projectId, urls })
    }

    async indexRagText(projectId: number, sourceName: string, text: string): Promise<AiResponse> {
      return this.post('/rag/index-text', { project_id: projectId, source_name: sourceName, text })
    }

    async listRag(projectId: number):Promise<AiResponse> {
      return this.get('/rag/list', { project_id: projectId })
    }

    async deleteRagSource(projectId: number, sourceUrl: string): Promise<AiResponse> {
      return this.post('/rag/delete-source', { project_id: projectId, source_url: sourceUrl })
    }

    async clearRagSources(projectId: number): Promise<AiResponse> {
      return this.post('/rag/clear', { project_id: projectId })
    }

    async auditPage(dto: { html: string; url?: string; keyword?: string }): Promise<AiResponse> {
      return this.post('/audit/page', { html: dto.html, url: dto.url, keyword: dto.keyword })
    }

    async rewriteSuggestions(dto: { html: string; url?: string; keyword?: string }): Promise<AiResponse> {
      return this.post('/audit/rewrite', { html: dto.html, url: dto.url, keyword: dto.keyword })
    }

    async enhanceGeo(dto: { html: string; url?: string; keyword?: string; provider?: string; model?: string }): Promise<AiResponse> {
        return this.post('/generate/geo-enhance', { html: dto.html, url: dto.url, keyword: dto.keyword, provider: dto.provider, model: dto.model })
    }

    async analyzeCompetitor(dto: { html: string; url?: string; keyword?: string }): Promise<AiResponse> {
      return this.post('/competitor/analyze', { html: dto.html, url: dto.url, keyword: dto.keyword })
    }

    async searchSerp(query: string, limit = 10): Promise<AiResponse> {
      return this.post('/serp/search', { query, limit })
    }

    async competitorGap(dto: {
      ownHtml: string
      ownUrl?: string
      keyword?: string
      competitors: Record<string, unknown>[]
    }): Promise<AiResponse> {
      return this.post('/competitor/gap', {
        own_html: dto.ownHtml,
        own_url: dto.ownUrl,
        keyword: dto.keyword,
        competitors: dto.competitors,
      })
    }

    private async post(path: string, body: unknown): Promise<AiResponse> {
      return this.call('POST', path, undefined, body)
    }

    /**
     * 统一出口:轮询选实例 + 只在"实例坏了"时切下一个。
     * 全部实例都失败时抛 BadGatewayException,并把每个实例的失败原因都带上 ——
     * 多实例环境下"哪个地址挂了"必须一眼看出来,否则排查只能靠猜。
     */
    private async call(
      method: 'GET' | 'POST',
      path: string,
      query?: Record<string, string | number>,
      body?: unknown,
    ): Promise<AiResponse> {
      const qs = query
        ? `?${new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))}`
        : ''
      const order = this.rotation()
      const failures: string[] = []

      for (const base of order) {
        let res: Response
        try {
          res = await fetch(`${base}${path}${qs}`, {
            method,
            headers: {
              'X-Internal-Token': this.token,
              // 透传当前请求的 trace_id:AI 服务会沿用它,这样一次用户操作在
              // NestJS 日志、ai_tasks.trace_id 与 FastAPI 日志里是同一个 id。
              // 没有请求上下文时(定时任务/启动期)不带头,由 AI 服务自己生成。
              ...(currentTraceId() ? { 'X-Trace-Id': currentTraceId() as string } : {}),
              ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
            // 单实例超时:没有它,一个卡住的实例会把整条链路拖死,轮询也轮不下去
            signal: AbortSignal.timeout(Number(process.env.AI_SERVICE_TIMEOUT_MS || 120000)),
          })
        } catch (e) {
          failures.push(`${base} 不可达(${e instanceof Error ? e.message : String(e)})`)
          this.logger.warn(`AI 服务实例不可达,尝试下一个:${base}`)
          continue
        }

        if (res.status >= 500) {
          failures.push(`${base} 返回 ${res.status}`)
          this.logger.warn(`AI 服务实例返回 ${res.status},尝试下一个:${base}`)
          continue
        }

        const text = await res.text()
        let data: AiResponse
        try {
          data = JSON.parse(text) as AiResponse
        } catch {
          // 拿到 HTML 基本就是打到了错误页/反代配置问题:换实例,但把线索留下
          failures.push(`${base} 响应不是 JSON(${text.slice(0, 60).replace(/\s+/g, ' ')})`)
          this.logger.warn(`AI 服务实例响应不是 JSON,尝试下一个:${base}`)
          continue
        }

        // 到这里说明实例是活的:业务错误直接抛,不切换(换实例只是把同一个错误再问一遍)
        if (data.status === 'error') {
          throw new BadGatewayException(`AI 服务错误: ${data.error?.message}`)
        }
        return data
      }

      throw new BadGatewayException(
        `AI 服务不可达(已尝试 ${order.length} 个实例): ${failures.join(' ; ') || '未配置实例'}`,
      )
    }

    /** 从游标开始轮询,保证请求分散到多个实例 */
    private rotation(): string[] {
      if (this.baseUrls.length === 0) return []
      const start = this.cursor % this.baseUrls.length
      this.cursor = (this.cursor + 1) % this.baseUrls.length
      return [...this.baseUrls.slice(start), ...this.baseUrls.slice(0, start)]
    }

     private async get(path: string, query: Record<string, string | number>): Promise<AiResponse> {
        return this.call('GET', path, query)
      }

  }