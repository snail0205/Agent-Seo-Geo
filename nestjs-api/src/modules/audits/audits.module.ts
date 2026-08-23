import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask, AuditReport } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsModule } from '../projects/projects.module'
import { AuditsController } from './audits.controller'
import { AuditsService } from './audits.service'

@Module({
    imports: [TypeOrmModule.forFeature([AuditReport, AiTask]), ProjectsModule],
    controllers: [AuditsController],
    providers: [AuditsService, AiClientService]
})

export class AuditsModule {}