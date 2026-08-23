import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask, Article } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsModule } from '../projects/projects.module'
import { ArticlesController } from './articles.controller'
import { ArticlesService } from './articles.service'

@Module({
    imports: [TypeOrmModule.forFeature([Article, AiTask]), ProjectsModule],
    controllers: [ArticlesController],
    providers: [ArticlesService, AiClientService],
  })
export class ArticlesModule {}