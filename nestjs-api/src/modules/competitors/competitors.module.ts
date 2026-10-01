import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask, Competitor } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsModule } from '../projects/projects.module'
import { TasksModule } from '../tasks/tasks.module'
import { CompetitorsController } from './competitors.controller'
import { CompetitorsService } from './competitors.service'

@Module({
  imports: [TypeOrmModule.forFeature([Competitor, AiTask]), ProjectsModule, TasksModule],
  controllers: [CompetitorsController],
  providers: [CompetitorsService, AiClientService],
  // worker 进程复用批量分析
  exports: [CompetitorsService],
})
export class CompetitorsModule {}
