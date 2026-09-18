import { Global, Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask } from '../entities'
import { QueueService } from './queue.service'
import { TaskProgressService } from './task-progress.service'

/**
 * 队列与进度基础设施。设为 @Global 是因为进度写入要被 articles / keywords /
 *  competitors 等多个业务模块复用,逐个 import 只会制造噪音。
 */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AiTask])],
  providers: [QueueService, TaskProgressService],
  exports: [QueueService, TaskProgressService],
})
export class QueueModule {}
