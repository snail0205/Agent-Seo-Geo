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
};
exports.AiClientService = AiClientService;
exports.AiClientService = AiClientService = __decorate([
    (0, common_1.Injectable)()
], AiClientService);
//# sourceMappingURL=ai-client.service.js.map