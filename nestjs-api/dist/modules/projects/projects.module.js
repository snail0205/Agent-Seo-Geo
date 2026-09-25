"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProjectsModule = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const entities_1 = require("../../entities");
const project_access_service_1 = require("./project-access.service");
const projects_controller_1 = require("./projects.controller");
const projects_service_1 = require("./projects.service");
const resource_scope_service_1 = require("./resource-scope.service");
let ProjectsModule = class ProjectsModule {
};
exports.ProjectsModule = ProjectsModule;
exports.ProjectsModule = ProjectsModule = __decorate([
    (0, common_1.Module)({
        imports: [
            typeorm_1.TypeOrmModule.forFeature([
                entities_1.Project,
                entities_1.ProjectMember,
                entities_1.User,
                entities_1.Article,
                entities_1.AuditReport,
                entities_1.Backlink,
                entities_1.Competitor,
                entities_1.Citation,
                entities_1.AiTask,
            ]),
        ],
        controllers: [projects_controller_1.ProjectsController],
        providers: [projects_service_1.ProjectsService, project_access_service_1.ProjectAccessService, resource_scope_service_1.ResourceScopeService],
        exports: [projects_service_1.ProjectsService, project_access_service_1.ProjectAccessService, resource_scope_service_1.ResourceScopeService],
    })
], ProjectsModule);
//# sourceMappingURL=projects.module.js.map