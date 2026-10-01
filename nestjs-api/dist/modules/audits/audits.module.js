"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuditsModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const entities_1 = require("../../entities");
const ai_client_service_1 = require("../../common/ai-client.service");
const projects_module_1 = require("../projects/projects.module");
const tasks_module_1 = require("../tasks/tasks.module");
const audits_controller_1 = require("./audits.controller");
const audits_service_1 = require("./audits.service");
let AuditsModule = class AuditsModule {
};
exports.AuditsModule = AuditsModule;
exports.AuditsModule = AuditsModule = __decorate([
    (0, common_1.Module)({
        imports: [typeorm_1.TypeOrmModule.forFeature([entities_1.AuditReport, entities_1.AiTask]), projects_module_1.ProjectsModule, tasks_module_1.TasksModule],
        controllers: [audits_controller_1.AuditsController],
        providers: [audits_service_1.AuditsService, ai_client_service_1.AiClientService],
        exports: [audits_service_1.AuditsService],
    })
], AuditsModule);
//# sourceMappingURL=audits.module.js.map