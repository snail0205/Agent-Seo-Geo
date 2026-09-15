import { Module } from '@nestjs/common'
import { TypeOrmModule } from '@nestjs/typeorm'
import { Citation } from '../../entities'
import { ProjectsModule } from '../projects/projects.module'
import { CitationsController } from './citations.controller'
import { CitationsService } from './citations.service'

@Module({
  imports: [TypeOrmModule.forFeature([Citation]), ProjectsModule],
  controllers: [CitationsController],
  providers: [CitationsService],
})
export class CitationsModule {}
