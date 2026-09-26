import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask, Article, ArticleRevision, AuditReport, Backlink, Citation, CmsPublishRecord, Keyword } from '../../entities'
import { ProjectsModule } from '../projects/projects.module'
import { ReportsController } from './reports.controller'
import { ReportsService } from './reports.service'

@Module({
  imports: [
    TypeOrmModule.forFeature([Article, Keyword, AuditReport, Citation, Backlink, AiTask, ArticleRevision, CmsPublishRecord]),
    ProjectsModule,
  ],
  controllers: [ReportsController],
  providers: [ReportsService],
})
export class ReportsModule {}
