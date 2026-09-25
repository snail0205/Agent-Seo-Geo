import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import {
  AiTask,
  Article,
  AuditReport,
  Backlink,
  Citation,
  Competitor,
  Project,
  ProjectMember,
  User,
} from '../../entities'
import { ProjectAccessService } from './project-access.service'
import { ProjectsController } from './projects.controller'
import { ProjectsService } from './projects.service'
import { ResourceScopeService } from './resource-scope.service'

@Module({
  imports: [
    // 这些实体只是为了 ResourceScopeService 能从资源 id 反查项目归属
    TypeOrmModule.forFeature([
      Project,
      ProjectMember,
      User,
      Article,
      AuditReport,
      Backlink,
      Competitor,
      Citation,
      AiTask,
    ]),
  ],
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectAccessService, ResourceScopeService],
  // 导出给全局 ProjectScopeGuard(在 AppModule 注册)复用
  exports: [ProjectsService, ProjectAccessService, ResourceScopeService],
})
export class ProjectsModule {}
