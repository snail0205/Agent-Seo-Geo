import { Body, Controller, Get, Post } from '@nestjs/common'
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
}
