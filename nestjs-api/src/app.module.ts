import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import * as path from 'path'
import { AllExceptionsFilter, ResponseInterceptor } from './common/http'
import { DevAuthGuard } from './common/dev-auth.guard'
import { ArticlesModule } from './modules/articles/articles.module'
import { KeywordsModule } from './modules/keywords/keywords.module'
import { ProjectsModule } from './modules/projects/projects.module'
import { TasksModule } from './modules/tasks/tasks.module'
import { AuditsModule } from './modules/audits/audits.module'
import { ModelConfigsModule } from './modules/model-config/model-configs.module'
import { BacklinksModule } from './modules/backlinks/backlins.module'
import { CitationsModule } from './modules/citations/citations.module'
import { ReportsModule } from './modules/reports/reports.module'
import { CompetitorsModule } from './modules/competitors/competitors.module'
import { SerpModule } from './modules/serp/serp.module'

  @Module({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          envFilePath: [path.resolve(process.cwd(), '..', '.env'), path.resolve(process.cwd(), '.env')],
        }),
        TypeOrmModule.forRoot({
          type: 'postgres',
          url: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5433/seogeo',
          autoLoadEntities: true,
          synchronize: false,
        }),
        ProjectsModule,
        KeywordsModule,
        ArticlesModule,
        TasksModule,
        AuditsModule,
        ModelConfigsModule,
        BacklinksModule,
        CitationsModule,
        ReportsModule,
        CompetitorsModule,
        SerpModule,
      ],
      providers: [
        { provide: APP_GUARD, useClass: DevAuthGuard },
        { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    })
export class AppModule {}