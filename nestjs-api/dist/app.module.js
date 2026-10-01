"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AppModule = void 0;
const common_1 = require("@nestjs/common");
const config_1 = require("@nestjs/config");
const core_1 = require("@nestjs/core");
const typeorm_1 = require("@nestjs/typeorm");
const path = require("path");
const http_1 = require("./common/http");
const queue_module_1 = require("./common/queue.module");
const secret_hygiene_module_1 = require("./common/secret-hygiene.module");
const auth_module_1 = require("./modules/auth/auth.module");
const auth_guard_1 = require("./modules/auth/auth.guard");
const project_scope_guard_1 = require("./modules/projects/project-scope.guard");
const cms_module_1 = require("./modules/cms/cms.module");
const articles_module_1 = require("./modules/articles/articles.module");
const keywords_module_1 = require("./modules/keywords/keywords.module");
const projects_module_1 = require("./modules/projects/projects.module");
const tasks_module_1 = require("./modules/tasks/tasks.module");
const audits_module_1 = require("./modules/audits/audits.module");
const model_configs_module_1 = require("./modules/model-config/model-configs.module");
const backlins_module_1 = require("./modules/backlinks/backlins.module");
const citations_module_1 = require("./modules/citations/citations.module");
const reports_module_1 = require("./modules/reports/reports.module");
const competitors_module_1 = require("./modules/competitors/competitors.module");
const serp_module_1 = require("./modules/serp/serp.module");
const alerts_module_1 = require("./modules/alerts/alerts.module");
let AppModule = class AppModule {
};
exports.AppModule = AppModule;
exports.AppModule = AppModule = __decorate([
    (0, common_1.Module)({
        imports: [
            config_1.ConfigModule.forRoot({
                isGlobal: true,
                envFilePath: [path.resolve(process.cwd(), '..', '.env'), path.resolve(process.cwd(), '.env')],
            }),
            typeorm_1.TypeOrmModule.forRoot({
                type: 'postgres',
                url: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5433/seogeo',
                autoLoadEntities: true,
                synchronize: false,
            }),
            projects_module_1.ProjectsModule,
            keywords_module_1.KeywordsModule,
            articles_module_1.ArticlesModule,
            tasks_module_1.TasksModule,
            audits_module_1.AuditsModule,
            model_configs_module_1.ModelConfigsModule,
            backlins_module_1.BacklinksModule,
            citations_module_1.CitationsModule,
            reports_module_1.ReportsModule,
            competitors_module_1.CompetitorsModule,
            serp_module_1.SerpModule,
            alerts_module_1.AlertsModule,
            queue_module_1.QueueModule,
            auth_module_1.AuthModule,
            cms_module_1.CmsModule,
            secret_hygiene_module_1.SecretHygieneModule,
        ],
        providers: [
            { provide: core_1.APP_GUARD, useClass: auth_guard_1.AuthGuard },
            { provide: core_1.APP_GUARD, useClass: project_scope_guard_1.ProjectScopeGuard },
            { provide: core_1.APP_INTERCEPTOR, useClass: http_1.ResponseInterceptor },
            { provide: core_1.APP_FILTER, useClass: http_1.AllExceptionsFilter },
        ],
    })
], AppModule);
//# sourceMappingURL=app.module.js.map