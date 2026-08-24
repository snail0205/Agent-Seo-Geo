import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common'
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

    export class UpdateArticleDto {
      @IsOptional()
      @IsString()
      title?: string

      @IsOptional()
      @IsString()
      content_html?: string

      @IsOptional()
      @IsString()
      review_notes?: string
    }

    export class ReviewActionDto {
      @IsOptional()
      @IsString()
      note?: string
    }

    export class PublishDto {
      @IsOptional()
      @IsString()
      url?: string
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

      @Patch(':id')
      update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateArticleDto) {
        return this.articles.update(id, dto)
      }

      @Delete(':id')
      remove(@Param('id', ParseIntPipe) id: number) {
        return this.articles.remove(id)
      }

      @Post(':id/submit')
      submit(@Param('id', ParseIntPipe) id: number) {
        return this.articles.submitReview(id)
      }

      @Post(':id/approve')
      approve(@Param('id', ParseIntPipe) id: number, @Body() dto: ReviewActionDto) {
        return this.articles.approve(id, dto.note)
      }

      @Post(':id/reject')
      reject(@Param('id', ParseIntPipe) id: number, @Body() dto: ReviewActionDto) {
        return this.articles.reject(id, dto.note ?? '')
      }

      @Post(':id/publish')
      publish(@Param('id', ParseIntPipe) id: number, @Body() dto: PublishDto) {
        return this.articles.publish(id, dto.url)
      }
    }