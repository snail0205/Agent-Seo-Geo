import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask } from '../../entities'
import { TasksController } from './tasks.controller'
import { TasksService } from './tasks.service'

@Module({
  imports: [TypeOrmModule.forFeature([AiTask])],
  controllers: [TasksController],
  providers: [TasksService],
  // 业务模块的控制器要注入它,才能给长耗时入口开一条 async 通道(PRD 4)
  exports: [TasksService],
})
export class TasksModule {}
