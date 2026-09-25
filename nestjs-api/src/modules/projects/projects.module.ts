import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Project, ProjectMember, User } from '../../entities'
import { ProjectAccessService } from './project-access.service'
import { ProjectsController } from './projects.controller'
import { ProjectsService } from './projects.service'

@Module({
  imports: [TypeOrmModule.forFeature([Project, ProjectMember, User])],
  controllers: [ProjectsController],
  providers: [ProjectsService, ProjectAccessService],
  // ProjectAccessService 导出给全局 ProjectScopeGuard(在 AppModule 注册)复用
  exports: [ProjectsService, ProjectAccessService],
})
export class ProjectsModule {}
