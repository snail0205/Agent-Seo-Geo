"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AiClientService = void 0;
const common_1 = require("@nestjs/common");
let AiClientService = class AiClientService {
    constructor() {
        this.baseUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000';
        this.token = process.env.INTERNAL_API_TOKEN || 'dev-internal-token';
    }
    async expandKeywords(seed, count) {
        return this.post('/keywords/expand', { seed, count });
    }
    async analyzeKeywords(keywords) {
        return this.post('/keywords/analyze', { keywords });
    }
    async generateOutline(keyword, intent, contextChunks = []) {
        return this.post('/generate/outline', { keyword, intent, context_chunks: contextChunks });
    }
    async generateArticle(keyword, outline, contextChunks = [], provider, model, staged = false) {
        return this.post('/generate/article', { keyword, outline, context_chunks: contextChunks, provider, model, staged });
    }
    async regenerateStage(dto) {
        return this.post('/generate/stage-regen', {
            keyword: dto.keyword,
            outline: dto.outline,
            stage_key: dto.stageKey,
            context_chunks: dto.contextChunks ?? [],
            provider: dto.provider,
            model: dto.model,
        });
    }
    async searchRag(projectId, query, topK = 6) {
        return this.post('/rag/search', { project_id: projectId, query, top_k: topK });
    }
    async indexRag(projectId, urls) {
        return this.post('/rag/index', { project_id: projectId, urls });
    }
    async indexRagText(projectId, sourceName, text) {
        return this.post('/rag/index-text', { project_id: projectId, source_name: sourceName, text });
    }
    async listRag(projectId) {
        return this.get('/rag/list', { project_id: projectId });
    }
    async deleteRagSource(projectId, sourceUrl) {
        return this.post('/rag/delete-source', { project_id: projectId, source_url: sourceUrl });
    }
    async clearRagSources(projectId) {
        return this.post('/rag/clear', { project_id: projectId });
    }
    async auditPage(dto) {
        return this.post('/audit/page', { html: dto.html, url: dto.url, keyword: dto.keyword });
    }
    async rewriteSuggestions(dto) {
        return this.post('/audit/rewrite', { html: dto.html, url: dto.url, keyword: dto.keyword });
    }
    async enhanceGeo(dto) {
        return this.post('/generate/geo-enhance', { html: dto.html, url: dto.url, keyword: dto.keyword, provider: dto.provider, model: dto.model });
    }
    async analyzeCompetitor(dto) {
        return this.post('/competitor/analyze', { html: dto.html, url: dto.url, keyword: dto.keyword });
    }
    async searchSerp(query, limit = 10) {
        return this.post('/serp/search', { query, limit });
    }
    async competitorGap(dto) {
        return this.post('/competitor/gap', {
            own_html: dto.ownHtml,
            own_url: dto.ownUrl,
            keyword: dto.keyword,
            competitors: dto.competitors,
        });
    }
    async post(path, body) {
        let res;
        try {
            res = await fetch(`${this.baseUrl}${path}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-Internal-Token': this.token },
                body: JSON.stringify(body),
            });
        }
        catch (e) {
            throw new common_1.BadGatewayException(`AI 服务不可达: ${e}`);
        }
        const data = (await res.json());
        if (data.status === 'error') {
            throw new common_1.BadGatewayException(`AI 服务错误: ${data.error?.message}`);
        }
        return data;
    }
    async get(path, query) {
        const qs = new URLSearchParams(Object.entries(query).map(([k, v]) => [k, String(v)]));
        let res;
        try {
            res = await fetch(`${this.baseUrl}${path}?${qs}`, {
                headers: { 'X-Internal-Token': this.token },
            });
        }
        catch (e) {
            throw new common_1.BadGatewayException(`AI 服务不可达: ${e}`);
        }
        const data = (await res.json());
        if (data.status === 'error') {
            throw new common_1.BadGatewayException(`AI 服务错误: ${data.error?.message}`);
        }
        return data;
    }
};
exports.AiClientService = AiClientService;
exports.AiClientService = AiClientService = __decorate([
    (0, common_1.Injectable)()
], AiClientService);
//# sourceMappingURL=ai-client.service.js.map