import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common'
  import { InjectRepository } from '@nestjs/typeorm'
  import { Repository } from 'typeorm'
  import { ModelConfig } from '../../entities'

  const CAPABILITIES = ['chat', 'embed']

  interface ModelConfigDto {
    provider: string
    model_name: string
    base_url?: string
    api_key?: string
    capability?: string
    temperature?: number
    max_tokens?: number
    is_default?: boolean
    is_active?: boolean
  }

  @Injectable()
  export class ModelConfigsService {
    constructor(@InjectRepository(ModelConfig) private readonly configs: Repository<ModelConfig>) {}

    list(capability?: string) {
      const where = capability ? { capability } : {}
      return this.configs.find({ where, order: { id: 'DESC' } })
    }

    async create(dto: ModelConfigDto) {
      const capability = (dto.capability ?? 'chat').toLowerCase()
      if (!CAPABILITIES.includes(capability)) throw new BadRequestException('capability 仅支持 chat / embed')

      const dup = await this.configs.findOne({ where: { provider: dto.provider, modelName: dto.model_name } })
      if (dup) throw new BadRequestException(`模型 ${dto.provider}/${dto.model_name} 已存在`)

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
      })
      if (row.isDefault) await this.clearDefaultExclusive(capability)
      return this.configs.save(row)
    }

    async update(id: number, dto: Partial<ModelConfigDto>) {
      const row = await this.configs.findOne({ where: { id } })
      if (!row) throw new NotFoundException('模型配置不存在')

      const capability = (dto.capability ?? row.capability).toLowerCase()
      if (!CAPABILITIES.includes(capability)) throw new BadRequestException('capability 仅支持 chat / embed')

      if (dto.provider || dto.model_name) {
        const dup = await this.configs.findOne({
          where: { provider: dto.provider ?? row.provider, modelName: dto.model_name ?? row.modelName },
        })
        if (dup && dup.id !== id)
          throw new BadRequestException(`模型 ${dto.provider ?? row.provider}/${dto.model_name ?? row.modelName} 已存在`)
      }

      if (dto.base_url !== undefined) row.baseUrl = dto.base_url
      if (dto.api_key !== undefined) row.apiKey = dto.api_key
      if (dto.capability) row.capability = capability
      if (dto.temperature !== undefined) row.temperature = dto.temperature
      if (dto.max_tokens !== undefined) row.maxTokens = dto.max_tokens
      if (dto.is_active !== undefined) row.isActive = dto.is_active

      if (dto.is_default === true) {
        await this.clearDefaultExclusive(capability)
        row.isDefault = true
      } else if (dto.is_default === false) {
        row.isDefault = false
      }

      return this.configs.save(row)
    }

    async remove(id: number) {
      const row = await this.configs.findOne({ where: { id } })
      if (!row) throw new NotFoundException('模型配置不存在')
      await this.configs.delete(id)
      return { id, deleted: true }
    }

    private async clearDefaultExclusive(capability: string) {
      await this.configs
        .createQueryBuilder()
        .update(ModelConfig)
        .set({ isDefault: false })
        .where('capability = :capability', { capability })
        .execute()
    }
  }