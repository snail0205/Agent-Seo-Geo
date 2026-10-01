import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core'
import { TypeOrmModule } from '@nestjs/typeorm'
import * as path from 'path'
import { AllExceptionsFilter, ResponseInterceptor } from './common/http'
import { QueueModule } from './common/queue.module'
import { SecretHygieneModule } from './common/secret-hygiene.module'
import { AuthModule } from './modules/auth/auth.module'
import { AuthGuard } from './modules/auth/auth.guard'
import { ProjectScopeGuard } from './modules/projects/project-scope.guard'
import { CmsModule } from './modules/cms/cms.module'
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
import { AlertsModule } from './modules/alerts/alerts.module'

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
        // 告警聚合(PRD 8.3 / 11):把散落各处的 logger.warn 变成可查询的状态出口
        AlertsModule,
        // 队列/进度基础设施(PRD 4/11):全局模块,业务模块直接注入
        QueueModule,
        // 用户与权限(PRD 5.1):提供全局 AuthGuard 与 /api/auth/*
        AuthModule,
        // CMS 发布(PRD v2.0):站点配置、发布器与发布审计
        CmsModule,
        // 凭据加密迁移(PRD 11):启动时把存量明文密钥就地加密
        SecretHygieneModule,
      ],
      providers: [
        // 全局鉴权:Cookie / Bearer 会话,取代原先的共享静态令牌
        { provide: APP_GUARD, useClass: AuthGuard },
        // 项目归属校验(ACL):必须排在 AuthGuard 之后 —— 先有用户,才谈项目权限
        { provide: APP_GUARD, useClass: ProjectScopeGuard },
        { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
      ],
    })
export class AppModule {}