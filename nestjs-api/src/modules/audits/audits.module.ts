import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask, AuditReport } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsModule } from '../projects/projects.module'
import { TasksModule } from '../tasks/tasks.module'
import { AuditsController } from './audits.controller'
import { AuditsService } from './audits.service'

@Module({
    imports: [TypeOrmModule.forFeature([AuditReport, AiTask]), ProjectsModule, TasksModule],
    controllers: [AuditsController],
    providers: [AuditsService, AiClientService],
    // worker 进程复用审计执行路径(PRD 4:审计任务同样走队列,不再只能同步跑)
    exports: [AuditsService],
})

export class AuditsModule {}