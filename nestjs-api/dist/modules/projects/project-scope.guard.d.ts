import { CanActivate, ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ProjectAccessService } from './project-access.service';
export declare class ProjectScopeGuard implements CanActivate {
    private readonly reflector;
    private readonly access;
    constructor(reflector: Reflector, access: ProjectAccessService);
    canActivate(context: ExecutionContext): Promise<boolean>;
    private extractProjectId;
}
