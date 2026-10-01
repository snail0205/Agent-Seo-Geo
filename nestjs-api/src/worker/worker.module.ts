import { Module } from '@nestjs/common'
import { AppModule } from '../app.module'
import { ArticlesModule } from '../modules/articles/articles.module'
import { KeywordsModule } from '../modules/keywords/keywords.module'
import { SerpModule } from '../modules/serp/serp.module'
import { CompetitorsModule } from '../modules/competitors/competitors.module'
import { BacklinksModule } from '../modules/backlinks/backlins.module'
import { AuditsModule } from '../modules/audits/audits.module'
import { WorkerService } from './worker.service'

/**
 * worker 进程的模块:复用 AppModule(同一套 DB/配置/全局队列模块),
 * 只是不调用 listen(),因此不占端口、不进 HTTP 请求路径 —— 满足 PRD 12.3
 * 「FastAPI/Worker 与主 API 分离,避免长任务阻塞 API」。
 *
 * 注意:必须显式 import 导出服务的业务模块。Nest 的 exports 不具传递性,
 * 只 import AppModule 拿不到 ArticlesService/KeywordsService(它们由 AppModule
 * 的子模块导出,而 AppModule 自己什么都没 export)。
 */
@Module({
  imports: [
    AppModule,
    ArticlesModule,
    KeywordsModule,
    SerpModule,
    CompetitorsModule,
    BacklinksModule,
    AuditsModule,
  ],
  providers: [WorkerService],
  exports: [WorkerService],
})
export class WorkerModule {}
