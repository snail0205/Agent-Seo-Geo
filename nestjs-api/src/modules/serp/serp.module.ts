import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsModule } from '../projects/projects.module'
import { SerpController } from './serp.controller'
import { SerpService } from './serp.service'

@Module({
  imports: [TypeOrmModule.forFeature([AiTask]), ProjectsModule],
  controllers: [SerpController],
  // AiClientService 必须在本模块 providers 里再 provide 一份 —— 本仓库各
  // module 各自 provide 而非全局注册,漏了会启动即 DI 报错(competitors 踩过)。
  providers: [SerpService, AiClientService],
  // worker 进程复用同一套 SERP 执行路径
  exports: [SerpService],
})
export class SerpModule {}
