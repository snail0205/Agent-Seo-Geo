"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WorkerModule = void 0;
const common_1 = require("@nestjs/common");
const app_module_1 = require("../app.module");
const articles_module_1 = require("../modules/articles/articles.module");
const keywords_module_1 = require("../modules/keywords/keywords.module");
const serp_module_1 = require("../modules/serp/serp.module");
const competitors_module_1 = require("../modules/competitors/competitors.module");
const backlins_module_1 = require("../modules/backlinks/backlins.module");
const audits_module_1 = require("../modules/audits/audits.module");
const worker_service_1 = require("./worker.service");
let WorkerModule = class WorkerModule {
};
exports.WorkerModule = WorkerModule;
exports.WorkerModule = WorkerModule = __decorate([
    (0, common_1.Module)({
        imports: [
            app_module_1.AppModule,
            articles_module_1.ArticlesModule,
            keywords_module_1.KeywordsModule,
            serp_module_1.SerpModule,
            competitors_module_1.CompetitorsModule,
            backlins_module_1.BacklinksModule,
            audits_module_1.AuditsModule,
        ],
        providers: [worker_service_1.WorkerService],
        exports: [worker_service_1.WorkerService],
    })
], WorkerModule);
//# sourceMappingURL=worker.module.js.map