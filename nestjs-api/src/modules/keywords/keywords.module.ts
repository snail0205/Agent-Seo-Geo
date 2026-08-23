import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { AiTask, Keyword } from '../../entities'
import { AiClientService } from '../../common/ai-client.service'
import { ProjectsModule } from '../projects/projects.module'
import { KeywordsController } from './keywords.controller'
import { KeywordsService } from './keywords.service'

@Module({
  imports: [TypeOrmModule.forFeature([Keyword, AiTask]), ProjectsModule],
  controllers: [KeywordsController],
  providers: [KeywordsService, AiClientService],
})
export class KeywordsModule {}
