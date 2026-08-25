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
    ): Promise<AiResponse> {
      return this.post('/generate/article', { keyword, outline, context_chunks: contextChunks })
    }

    async searchRag(projectId: number, query: string, topK = 6): Promise<AiResponse> {
      return this.post('/rag/search', { project_id: projectId, query, top_k: topK })
    }

    async auditPage(dto: { html: string; url?: string; keyword?: string }): Promise<AiResponse> {
      return this.post('/audit/page', { html: dto.html, url: dto.url, keyword: dto.keyword }) 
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
  }