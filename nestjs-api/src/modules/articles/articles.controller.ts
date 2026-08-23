import { Body, Controller, Get, Param, ParseIntPipe, Post, Query } from '@nestjs/common'
  import { Type } from 'class-transformer'
  import { IsArray, IsInt, IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator'
  import { ArticlesService } from './articles.service'

  export class OutlineDto {
    @IsString()
    @IsNotEmpty()
    keyword: string

    @IsOptional()
    @IsString()
    intent?: string

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    project_id?: number

    @IsOptional()
    @Type(() => Boolean)
    with_rag?: boolean
  }

  export class GenerateArticleDto {
    @IsString()
    @IsNotEmpty()
    keyword: string

    @IsObject()
    outline: Record<string, unknown>

    @IsOptional()
    @IsArray()
    context_chunks?: Array<{ source_url: string; chunk: string }>

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    project_id?: number

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    keyword_id?: number
  }

  @Controller('articles')
  export class ArticlesController {
    constructor(private readonly articles: ArticlesService) {}

    @Get()
    list(@Query('project_id') projectId?: string) {
      return this.articles.list(projectId ? Number(projectId) : undefined)
    }

    @Get(':id')
    findOne(@Param('id', ParseIntPipe) id: number) {
      return this.articles.findOne(id)
    }

    @Post('outline')
    outline(@Body() dto: OutlineDto) {
      return this.articles.generateOutline(dto)
    }

    @Post()
    create(@Body() dto: GenerateArticleDto) {
      return this.articles.generateArticle(dto)
    }
  }