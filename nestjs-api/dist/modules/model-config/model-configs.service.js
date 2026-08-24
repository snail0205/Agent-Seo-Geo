"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ModelConfigsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const CAPABILITIES = ['chat', 'embed'];
let ModelConfigsService = class ModelConfigsService {
    constructor(configs) {
        this.configs = configs;
    }
    list(capability) {
        const where = capability ? { capability } : {};
        return this.configs.find({ where, order: { id: 'DESC' } });
    }
    async create(dto) {
        const capability = (dto.capability ?? 'chat').toLowerCase();
        if (!CAPABILITIES.includes(capability))
            throw new common_1.BadRequestException('capability 仅支持 chat / embed');
        const dup = await this.configs.findOne({ where: { provider: dto.provider, modelName: dto.model_name } });
        if (dup)
            throw new common_1.BadRequestException(`模型 ${dto.provider}/${dto.model_name} 已存在`);
        const row = this.configs.create({
            provider: dto.provider,
            modelName: dto.model_name,
            baseUrl: dto.base_url ?? null,
            apiKey: dto.api_key ?? null,
            capability,
            temperature: dto.temperature ?? 0.7,
            maxTokens: dto.max_tokens ?? 2048,
            isDefault: dto.is_default ?? false,
            isActive: dto.is_active ?? true,
        });
        if (row.isDefault)
            await this.clearDefaultExclusive(capability);
        return this.configs.save(row);
    }
    async update(id, dto) {
        const row = await this.configs.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('模型配置不存在');
        const capability = (dto.capability ?? row.capability).toLowerCase();
        if (!CAPABILITIES.includes(capability))
            throw new common_1.BadRequestException('capability 仅支持 chat / embed');
        if (dto.provider || dto.model_name) {
            const dup = await this.configs.findOne({
                where: { provider: dto.provider ?? row.provider, modelName: dto.model_name ?? row.modelName },
            });
            if (dup && dup.id !== id)
                throw new common_1.BadRequestException(`模型 ${dto.provider ?? row.provider}/${dto.model_name ?? row.modelName} 已存在`);
        }
        if (dto.base_url !== undefined)
            row.baseUrl = dto.base_url;
        if (dto.api_key !== undefined)
            row.apiKey = dto.api_key;
        if (dto.capability)
            row.capability = capability;
        if (dto.temperature !== undefined)
            row.temperature = dto.temperature;
        if (dto.max_tokens !== undefined)
            row.maxTokens = dto.max_tokens;
        if (dto.is_active !== undefined)
            row.isActive = dto.is_active;
        if (dto.is_default === true) {
            await this.clearDefaultExclusive(capability);
            row.isDefault = true;
        }
        else if (dto.is_default === false) {
            row.isDefault = false;
        }
        return this.configs.save(row);
    }
    async remove(id) {
        const row = await this.configs.findOne({ where: { id } });
        if (!row)
            throw new common_1.NotFoundException('模型配置不存在');
        await this.configs.delete(id);
        return { id, deleted: true };
    }
    async clearDefaultExclusive(capability) {
        await this.configs
            .createQueryBuilder()
            .update(entities_1.ModelConfig)
            .set({ isDefault: false })
            .where('capability = :capability', { capability })
            .execute();
    }
};
exports.ModelConfigsService = ModelConfigsService;
exports.ModelConfigsService = ModelConfigsService = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.ModelConfig)),
    __metadata("design:paramtypes", [typeorm_2.Repository])
], ModelConfigsService);
//# sourceMappingURL=model-configs.service.js.map