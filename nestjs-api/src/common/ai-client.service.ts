import { BadGatewayException, Injectable } from '@nestjs/common'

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

  @Injectable()
  export class AiClientService {
    private readonly baseUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000'
    private readonly token = process.env.INTERNAL_API_TOKEN || 'dev-internal-token'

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
      let res: Response
      try {
        res = await fetch(`${this.baseUrl}${path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Internal-Token': this.token },
          body: JSON.stringify(body),
        })
      } catch (e) {
        throw new BadGatewayException(`AI 服务不可达: ${e}`)
      }
      const data = (await res.json()) as AiResponse
      if (data.status === 'error') {
        throw new BadGatewayException(`AI 服务错误: ${data.error?.message}`)
      }
      return data
    }

     private async get(path: string, query: Record<string, string | number>): Promise<AiResponse> {
        const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]))
        let res: Response
        try {
          res = await fetch(`${this.baseUrl}${path}?${qs}`, {
            headers: { 'X-Internal-Token': this.token },
          })
        } catch (e) {
          throw new BadGatewayException(`AI 服务不可达: ${e}`)
        }
        const data = (await res.json()) as AiResponse
        if (data.status === 'error') {
          throw new BadGatewayException(`AI 服务错误: ${data.error?.message}`)
        }
        return data
      }

  }