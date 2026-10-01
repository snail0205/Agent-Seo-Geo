import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { CmsSite, ModelConfig } from '../entities'
import { SecretHygieneService } from './secret-hygiene.service'

/**
 * 凭据加密迁移(PRD 11)。单独成模块是为了让它对实体仓储的依赖不外溢到 AppModule:
 * 启动时扫一遍存量明文并就地加密,详见 SecretHygieneService。
 */
@Module({
  imports: [TypeOrmModule.forFeature([ModelConfig, CmsSite])],
  providers: [SecretHygieneService],
})
export class SecretHygieneModule {}
