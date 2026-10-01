import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask, Article, CmsSite, ModelConfig } from '../../entities'
import { AlertsController } from './alerts.controller'
import { AlertsService } from './alerts.service'

/**
 * 告警聚合(PRD 8.3 / 11)。只依赖既有实体与全局的 QueueService,
 * 不新建表、不写状态 —— 详见 AlertsService 的说明。
 */
@Module({
  imports: [TypeOrmModule.forFeature([AiTask, Article, ModelConfig, CmsSite])],
  controllers: [AlertsController],
  providers: [AlertsService],
})
export class AlertsModule {}
