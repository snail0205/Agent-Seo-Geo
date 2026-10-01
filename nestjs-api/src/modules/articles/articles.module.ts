import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask, Article, ArticleRevision } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsModule } from '../projects/projects.module'
import { TasksModule } from '../tasks/tasks.module'
import { ArticlesController } from './articles.controller'
import { ArticlesService } from './articles.service'

@Module({
    imports: [TypeOrmModule.forFeature([Article, AiTask, ArticleRevision]), ProjectsModule, TasksModule],
    controllers: [ArticlesController],
    providers: [ArticlesService, AiClientService],
    // worker 进程要复用同一套编排,因此必须导出(见 src/worker)
    exports: [ArticlesService],
  })
export class ArticlesModule {}