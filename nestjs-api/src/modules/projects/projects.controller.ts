import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post } from '@nestjs/common'
  import { IsNotEmpty, IsOptional, IsString } from 'class-validator'
  import { ProjectsService } from './projects.service'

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

  @Controller('projects')
  export class ProjectsController {
    constructor(private readonly projects: ProjectsService) {}

    @Get()
    list() {
      return this.projects.list()
    }

    @Post()
    create(@Body() dto: CreateProjectDto) {
      return this.projects.create(dto)
    }

    @Patch(':id')
    update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateProjectDto) {
      return this.projects.update(id, dto)
    }

    @Delete(':id')
    remove(@Param('id', ParseIntPipe) id: number) {
      return this.projects.remove(id)
    }
  }