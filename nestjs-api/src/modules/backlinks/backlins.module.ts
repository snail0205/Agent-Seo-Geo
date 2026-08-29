import { Module } from '@nestjs/common'
  import { TypeOrmModule } from '@nestjs/typeorm'
  import { Backlink } from '../../entities'
  import { ProjectsModule } from '../projects/projects.module'
  import { BacklinksController } from './backlinks.controller'
  import { BacklinksService } from './backlinks.service'

  @Module({
    imports: [TypeOrmModule.forFeature([Backlink]), ProjectsModule],
    controllers: [BacklinksController],
    providers: [BacklinksService],
  })
  export class BacklinksModule {}