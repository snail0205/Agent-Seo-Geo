"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SerpModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const entities_1 = require("../../entities");
const ai_client_service_1 = require("../../common/ai-client.service");
const projects_module_1 = require("../projects/projects.module");
const serp_controller_1 = require("./serp.controller");
const serp_service_1 = require("./serp.service");
let SerpModule = class SerpModule {
};
exports.SerpModule = SerpModule;
exports.SerpModule = SerpModule = __decorate([
    (0, common_1.Module)({
        imports: [typeorm_1.TypeOrmModule.forFeature([entities_1.AiTask]), projects_module_1.ProjectsModule],
        controllers: [serp_controller_1.SerpController],
        providers: [serp_service_1.SerpService, ai_client_service_1.AiClientService],
        exports: [serp_service_1.SerpService],
    })
], SerpModule);
//# sourceMappingURL=serp.module.js.map