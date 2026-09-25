import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Req } from '@nestjs/common'
  import { Type } from 'class-transformer'
  import { IsIn, IsInt, IsNotEmpty, IsOptional, IsString } from 'class-validator'
  import type { Request } from 'express'
  import type { AuthUser } from '../auth/auth.service'
  import { ProjectAccessService, type ProjectRole } from './project-access.service'
  import { ProjectsService } from './projects.service'

  type AuthedRequest = Request & { user?: AuthUser }

  export class CreateProjectDto {
    @IsString()
    @IsNotEmpty()
    name: string

    @IsOptional()
    @IsString()
    domain?: string

    @IsOptional()
    @IsString()
    language?: string
  }

  export class UpdateProjectDto {
    @IsOptional()
    @IsString()
    @IsNotEmpty()
    name?: string

    @IsOptional()
    @IsString()
    domain?: string

    @IsOptional()
    @IsString()
    language?: string
  }

  /** 成员角色只能是 editor/viewer;owner 由项目的 owner_id 决定,不在这里指派 */
  export class AddMemberDto {
    @Type(() => Number)
    @IsInt()
    user_id: number

    @IsOptional()
    @IsIn(['editor', 'viewer'])
    role?: ProjectRole
  }

  export class SetMemberRoleDto {
    @IsIn(['editor', 'viewer'])
    role: ProjectRole
  }

  @Controller('projects')
  export class ProjectsController {
    constructor(
      private readonly projects: ProjectsService,
      private readonly access: ProjectAccessService,
    ) {}

    @Get()
    list(@Req() req: AuthedRequest) {
      return this.projects.list(req.user)
    }

    @Post()
    create(@Body() dto: CreateProjectDto, @Req() req: AuthedRequest) {
      return this.projects.create(dto, req.user)
    }

    @Patch(':id')
    update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateProjectDto, @Req() req: AuthedRequest) {
      return this.projects.update(id, dto, req.user)
    }

    @Delete(':id')
    remove(@Param('id', ParseIntPipe) id: number, @Req() req: AuthedRequest) {
      return this.projects.remove(id, req.user)
    }

    // ---------- 项目成员(项目级 ACL) ----------

    /** 项目成员列表:有读权限即可见(成员之间能看到彼此是谁) */
    @Get(':id/members')
    async members(@Param('id', ParseIntPipe) id: number, @Req() req: AuthedRequest) {
      if (req.user) await this.access.assertRead(req.user, id)
      return this.access.listMembers(id)
    }

    /** 加成员或改角色:仅项目归属人 / 全局 admin */
    @Post(':id/members')
    async addMember(
      @Param('id', ParseIntPipe) id: number,
      @Body() dto: AddMemberDto,
      @Req() req: AuthedRequest,
    ) {
      if (req.user) await this.access.assertManage(req.user, id)
      return this.access.upsertMember(id, dto.user_id, dto.role ?? 'editor')
    }

    @Patch(':id/members/:userId')
    async setMemberRole(
      @Param('id', ParseIntPipe) id: number,
      @Param('userId', ParseIntPipe) userId: number,
      @Body() dto: SetMemberRoleDto,
      @Req() req: AuthedRequest,
    ) {
      if (req.user) await this.access.assertManage(req.user, id)
      return this.access.upsertMember(id, userId, dto.role)
    }

    @Delete(':id/members/:userId')
    async removeMember(
      @Param('id', ParseIntPipe) id: number,
      @Param('userId', ParseIntPipe) userId: number,
      @Req() req: AuthedRequest,
    ) {
      if (req.user) await this.access.assertManage(req.user, id)
      return this.access.removeMember(id, userId)
    }
  }
