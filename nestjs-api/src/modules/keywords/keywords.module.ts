import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask, Keyword } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsModule } from '../projects/projects.module'
import { TasksModule } from '../tasks/tasks.module'
import { KeywordsController } from './keywords.controller'
import { KeywordsService } from './keywords.service'

@Module({
  imports: [TypeOrmModule.forFeature([Keyword, AiTask]), ProjectsModule, TasksModule],
  controllers: [KeywordsController],
  providers: [KeywordsService, AiClientService],
  // worker 进程复用异步执行路径
  exports: [KeywordsService],
})
export class KeywordsModule {}
