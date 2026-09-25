import { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ProjectAccessService } from './project-access.service';
import { ResourceScopeService } from './resource-scope.service';
export declare class ProjectScopeGuard implements CanActivate {
    private readonly reflector;
    private readonly access;
    private readonly resources;
    private static readonly PROJECT_FREE_PREFIXES;
    constructor(reflector: Reflector, access: ProjectAccessService, resources: ResourceScopeService);
    canActivate(context: ExecutionContext): Promise<boolean>;
    private normalizePath;
    private resolveProjectId;
}
