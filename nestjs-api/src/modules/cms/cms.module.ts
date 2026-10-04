import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Article, CmsMedia, CmsPublishRecord, CmsSite } from '../../entities'
import { ProjectsModule } from '../projects/projects.module'
import { CmsController } from './cms.controller'
import { CmsService } from './cms.service'

/**
 * CMS 发布(PRD v2.0 / 5.1)。
 * 依赖 ProjectsModule 拿到 ProjectAccessService 做项目级权限判定。
 */
@Module({
  imports: [TypeOrmModule.forFeature([CmsSite, CmsPublishRecord, CmsMedia, Article]), ProjectsModule],
  controllers: [CmsController],
  providers: [CmsService],
  exports: [CmsService],
})
export class CmsModule {}
