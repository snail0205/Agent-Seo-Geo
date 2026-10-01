import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { ModelConfig } from '../../entities'
import {
  describeSecret,
  encryptSecret,
  SecretKeyMissingError,
  secretKeyMissingHint,
} from '../../common/secret-box'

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

  /**
   * 对外的模型配置视图。
   *
   * **不含 api_key**。这个接口此前把整行(含外部 Provider 的明文密钥)原样返回给前端,
   * 只要有一次请求被日志/代理/浏览器插件记下来,密钥就等于公开。现在只回传
   * 「是否已配置」与「存储形态」,前端用留空表示"不修改"。
   */
  export interface ModelConfigView {
    id: number
    provider: string
    modelName: string
    baseUrl: string | null
    capability: string
    temperature: number | null
    maxTokens: number | null
    isDefault: boolean
    isActive: boolean
    createdAt: Date | null
    /** 是否已保存密钥(密钥本身永不回传) */
    apiKeySet: boolean
    /** encrypted = 已加密;legacy-plaintext = 历史明文(等待迁移);empty = 未配置 */
    apiKeyStorage: 'encrypted' | 'legacy-plaintext' | 'empty'
  }

  @Injectable()
  export class ModelConfigsService {
    constructor(@InjectRepository(ModelConfig) private readonly configs: Repository<ModelConfig>) {}

    async list(capability?: string): Promise<ModelConfigView[]> {
      const where = capability ? { capability } : {}
      const rows = await this.configs.find({ where, order: { id: 'DESC' } })
      return rows.map((row) => this.toView(row))
    }

    async create(dto: ModelConfigDto): Promise<ModelConfigView> {
      const capability = (dto.capability ?? 'chat').toLowerCase()
      if (!CAPABILITIES.includes(capability)) throw new BadRequestException('capability 仅支持 chat / embed')

      const dup = await this.configs.findOne({ where: { provider: dto.provider, modelName: dto.model_name } })
      if (dup) throw new BadRequestException(`模型 ${dto.provider}/${dto.model_name} 已存在`)

      const row = this.configs.create({
        provider: dto.provider,
        modelName: dto.model_name,
        baseUrl: dto.base_url ?? null,
        apiKey: this.encryptOrFail(dto.api_key),
        capability,
        temperature: dto.temperature ?? 0.7,
        maxTokens: dto.max_tokens ?? 2048,
        isDefault: dto.is_default ?? false,
        isActive: dto.is_active ?? true,
      })
      if (row.isDefault) await this.clearDefaultExclusive(capability)
      return this.toView(await this.configs.save(row))
    }

    async update(id: number, dto: Partial<ModelConfigDto>): Promise<ModelConfigView> {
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
      // 三态语义,和"回传密钥"这件事配套:
      //   undefined = 不改动;空串 = 清除密钥;非空 = 覆盖。
      // 前端因此可以永远不回传密钥原文(它拿不到),只表达"改/清/不动"。
      if (dto.api_key !== undefined) {
        row.apiKey = dto.api_key === '' ? null : this.encryptOrFail(dto.api_key)
      }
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

      return this.toView(await this.configs.save(row))
    }

    async remove(id: number) {
      const row = await this.configs.findOne({ where: { id } })
      if (!row) throw new NotFoundException('模型配置不存在')
      await this.configs.delete(id)
      return { id, deleted: true }
    }

    /**
     * 加密失败 = 服务没配好,不是用户输错了。返回 503 而不是 400,
     * 因为把密钥明文写进库是服务端必须拒绝的事(见 secret-box 的 fail-closed 说明)。
     */
    private encryptOrFail(plain: string | undefined): string | null {
      try {
        return encryptSecret(plain)
      } catch (e) {
        if (e instanceof SecretKeyMissingError) throw new ServiceUnavailableException(secretKeyMissingHint())
        throw e
      }
    }

    private toView(row: ModelConfig): ModelConfigView {
      return {
        id: row.id,
        provider: row.provider,
        modelName: row.modelName,
        baseUrl: row.baseUrl,
        capability: row.capability,
        temperature: row.temperature == null ? null : Number(row.temperature),
        maxTokens: row.maxTokens,
        isDefault: row.isDefault,
        isActive: row.isActive,
        createdAt: row.createdAt ?? null,
        apiKeySet: !!row.apiKey,
        apiKeyStorage: describeSecret(row.apiKey),
      }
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
