"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CitationsModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const entities_1 = require("../../entities");
const projects_module_1 = require("../projects/projects.module");
const citations_controller_1 = require("./citations.controller");
const citations_service_1 = require("./citations.service");
let CitationsModule = class CitationsModule {
};
exports.CitationsModule = CitationsModule;
exports.CitationsModule = CitationsModule = __decorate([
    (0, common_1.Module)({
        imports: [typeorm_1.TypeOrmModule.forFeature([entities_1.Citation]), projects_module_1.ProjectsModule],
        controllers: [citations_controller_1.CitationsController],
        providers: [citations_service_1.CitationsService],
    })
], CitationsModule);
//# sourceMappingURL=citations.module.js.map