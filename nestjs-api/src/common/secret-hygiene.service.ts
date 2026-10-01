import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Not, Repository } from 'typeorm'
import { CmsSite, ModelConfig } from '../entities'
import {
  encryptSecret,
  isEncryptedSecret,
  SecretKeyMissingError,
  secretKeyMissingHint,
  secretKeySource,
} from './secret-box'

/** 老方案给明文打过这个前缀,迁移时要去掉再加密 */
const PREFIX_PLAIN = 'plain:'

/**
 * 存量凭据的加密迁移(PRD 11「用户数据加密存储」的收尾)。
 *
 * 加密是后加的:此前的 model_configs.api_key 与 cms_sites.secret_cipher 都是明文入库。
 * 光把写入路径改成加密还不够 —— 库里那些老行不会自己变成密文,而"以为加密了、
 * 其实历史数据仍是明文"是最危险的中间态。这里在应用启动时扫一遍并就地加密。
 *
 * 几点刻意的取舍:
 * - 幂等:只处理非 enc:v1: 的形态,已经是密文的行原样跳过,可反复启动;
 * - 条件更新:UPDATE ... WHERE api_key = <读到的旧值>,避免与另一个实例的迁移互相覆盖;
 * - 先备份后写?不做 —— 明文→密文的转换在密钥可用时可逆,而多留一份明文副本
 *   恰恰违背这次改动的目的。密文只写不回显,读不出来就是密钥配错了,应当立刻报警。
 * - 密钥缺失时**不迁移也不报错**:老数据仍可被读取(兼容分支),只在启动日志里说明。
 */
@Injectable()
export class SecretHygieneService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SecretHygieneService.name)

  constructor(
    @InjectRepository(ModelConfig) private readonly modelConfigs: Repository<ModelConfig>,
    @InjectRepository(CmsSite) private readonly cmsSites: Repository<CmsSite>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      // 探测密钥是否可用:不可用就只报告,不迁移
      encryptSecret('probe')
    } catch (e) {
      if (e instanceof SecretKeyMissingError) {
        this.logger.warn(`${secretKeyMissingHint()}存量明文凭据保持原样(仍可读取),但不会自动加密。`)
        return
      }
      throw e
    }

    const models = await this.migrateModelKeys()
    const sites = await this.migrateCmsSecrets()
    if (models.skipped || sites.skipped) {
      this.logger.warn(
        `凭据加密迁移:模型密钥 ${models.migrated} 条已加密(${models.skipped} 条失败,` +
          `下次启动会重试),站点凭证 ${sites.migrated} 条已加密(${sites.skipped} 条失败)`,
      )
    } else if (models.migrated || sites.migrated) {
      this.logger.log(
        `凭据加密迁移完成(密钥来自 ${secretKeySource()}):模型密钥 ${models.migrated} 条,站点凭证 ${sites.migrated} 条`,
      )
    } else {
      this.logger.log(`凭据加密已就绪(密钥来自 ${secretKeySource()}),无存量明文需要迁移`)
    }
  }

  private async migrateModelKeys(): Promise<{ migrated: number; skipped: number }> {
    const rows = await this.modelConfigs.find({
      where: { apiKey: Not(IsNull()) },
      select: { id: true, apiKey: true },
    })
    let migrated = 0
    let skipped = 0
    for (const row of rows) {
      const current = row.apiKey
      if (isEncryptedSecret(current)) continue
      const plain = current!.startsWith(PREFIX_PLAIN) ? current!.slice(PREFIX_PLAIN.length) : current!
      try {
        const cipher = encryptSecret(plain)!
        const res = await this.modelConfigs
          .createQueryBuilder()
          .update(ModelConfig)
          .set({ apiKey: cipher })
          .where('id = :id AND api_key = :current', { id: row.id, current })
          .execute()
        if (res.affected) migrated += 1
      } catch (e) {
        skipped += 1
        this.logger.warn(`模型配置 ${row.id} 的密钥迁移失败: ${e instanceof Error ? e.message : e}`)
      }
    }
    return { migrated, skipped }
  }

  private async migrateCmsSecrets(): Promise<{ migrated: number; skipped: number }> {
    const rows = await this.cmsSites.find({
      where: { secretCipher: Not(IsNull()) },
      select: { id: true, secretCipher: true },
    })
    let migrated = 0
    let skipped = 0
    for (const row of rows) {
      const current = row.secretCipher
      if (isEncryptedSecret(current)) continue
      const plain = current!.startsWith(PREFIX_PLAIN) ? current!.slice(PREFIX_PLAIN.length) : current!
      try {
        const cipher = encryptSecret(plain)!
        const res = await this.cmsSites
          .createQueryBuilder()
          .update(CmsSite)
          .set({ secretCipher: cipher })
          .where('id = :id AND secret_cipher = :current', { id: row.id, current })
          .execute()
        if (res.affected) migrated += 1
      } catch (e) {
        skipped += 1
        this.logger.warn(`站点配置 ${row.id} 的凭证迁移失败: ${e instanceof Error ? e.message : e}`)
      }
    }
    return { migrated, skipped }
  }
}
