import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common'
import { Type } from 'class-transformer'
import { ArrayNotEmpty, IsArray, IsBoolean, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Max, Min, MinLength, ValidateNested } from 'class-validator'
import type { Request } from 'express'
import type { AuthUser } from '../auth/auth.service'
import { ArticlesService } from './articles.service'

type AuthedRequest = Request & { user?: AuthUser }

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

      @IsOptional()
      @Type(() => Boolean)
      staged?: boolean

      @IsOptional()
      @Type(() => Boolean)
      with_rag?: boolean
    }

    export class RegenerateStageDto {
      @IsString()
      @IsNotEmpty()
      keyword: string

      @IsObject()
      outline: Record<string, unknown>

      @IsString()
      @IsNotEmpty()
      stage_key: string

      @IsOptional()
      @IsArray()
      context_chunks?: Array<{ source_url: string; chunk: string }>

      @IsOptional()
      @IsString()
      provider?: string

      @IsOptional()
      @IsString()
      model?: string

      @IsOptional()
      @Type(() => Boolean)
      with_rag?: boolean

      @IsOptional()
      @Type(() => Number)
      @IsInt()
      project_id?: number

      // 人工改写埋点(PRD 2.2 段落改写比例)需要知道改的是哪篇文章。
      // 注意:全局 ValidationPipe 开了 whitelist,DTO 里不声明的字段会被静默剥离 ——
      // 只在 service 入参上加是没用的。
      @IsOptional()
      @Type(() => Number)
      @IsInt()
      article_id?: number
    }
    export class CompareModelDto {
        @IsString()
        @IsNotEmpty()
        provider: string

        @IsString()
        @IsNotEmpty()
        model: string
      }

      export class CompareArticleDto {
        @IsString()
        @IsNotEmpty()
        keyword: string

        @IsObject()
        outline: Record<string, unknown>

        @IsOptional()
        @IsArray()
        context_chunks?: Array<{ source_url: string; chunk: string }>

        @IsOptional()
        @Type(() => Boolean)
        with_rag?: boolean

        @IsOptional()
        @Type(() => Number)
        @IsInt()
        project_id?: number

        @IsArray()
        @ValidateNested({ each: true })
        @Type(() => CompareModelDto)
        models: CompareModelDto[]
      }

      export class PickArticleDto {
        @IsString()
        @IsNotEmpty()
        keyword: string

        @IsObject()
        outline: Record<string, unknown>

        @IsOptional()
        @Type(() => Number)
        @IsInt()
        project_id?: number

        @IsString()
        @IsNotEmpty()
        provider: string

        @IsString()
        @IsNotEmpty()
        model: string

        @IsString()
        html: string

        // 采纳时的可信度评分需要知道正文是否基于 RAG 素材(见 scoreTrust):
        // 不声明在这里会被全局 ValidationPipe(whitelist) 静默丢掉
        @IsOptional()
        @IsBoolean()
        with_rag?: boolean

        @IsOptional()
        @IsObject()
        seo?: {
          score?: number | null
          geo?: { score?: number; checks?: any[] }
          issues?: any[]
          suggestions?: string[]
        }
    }

    export class GeoEnhanceDto {
          @IsString()
          @IsNotEmpty()
          html: string

          @IsOptional()
          @IsString()
          url?: string

          @IsOptional()
          @IsString()
          keyword?: string

          @IsOptional()
          @IsString()
          provider?: string

          @IsOptional()
          @IsString()
          model?: string

          @IsOptional()
          @Type(() => Number)
          @IsInt()
          project_id?: number
      }

    export class RagIndexDto {
        @IsArray()
        @IsString({ each: true })
        @ArrayNotEmpty()
        urls: string[]

        @IsOptional()
        @Type(() => Number)
        @IsInt()
        project_id?: number
      }

    export class RagIndexTextDto {
        @IsString()
        @IsNotEmpty()
        source_name: string

        @IsString()
        @IsNotEmpty()
        text: string

        @IsOptional()
        @Type(() => Number)
        @IsInt()
        project_id?: number
      }

    export class RagSourceDeleteDto {
        @IsString()
        @IsNotEmpty()
        source_url: string

        @IsOptional()
        @Type(() => Number)
        @IsInt()
        project_id?: number
      }

    export class RagClearDto {
        @IsOptional()
        @Type(() => Number)
        @IsInt()
        project_id?: number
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

    /** 人工修正可信度:目标分必填,说明必填(留痕用,也是回溯的唯一依据) */
    export class AdjustConfidenceDto {
      @Type(() => Number)
      @IsInt()
      @Min(0)
      @Max(100)
      confidence: number

      @IsString()
      @IsNotEmpty()
      @MinLength(4)
      note: string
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
      @Post('compare')
      compare(@Body() dto: CompareArticleDto) {
        return this.articles.compare(dto)
      }

      @Post('pick')
      pick(@Body() dto: PickArticleDto) {
        return this.articles.pick(dto)
      }

      @Post('regenerate-stage')
      regenerateStage(@Body() dto: RegenerateStageDto) {
        return this.articles.regenerateStage(dto)
      }

      @Post('geo-enhance')
      geoEnhance(@Body() dto: GeoEnhanceDto) {
        return this.articles.geoEnhance(dto)
      }

      @Post('rag/index')
      ragIndex(@Body() dto: RagIndexDto) {
        return this.articles.ragIndex(dto)
      }

      @Post('rag/index-text')
      ragIndexText(@Body() dto: RagIndexTextDto) {
        return this.articles.ragIndexText(dto)
      }

      @Post('rag/delete-source')
      ragDeleteSource(@Body() dto: RagSourceDeleteDto) {
        return this.articles.ragDeleteSource(dto)
      }

      @Post('rag/clear')
      ragClear(@Body() dto: RagClearDto) {
        return this.articles.ragClear(dto.project_id)
      }

      @Get('rag/list')
      ragList(@Query('project_id') projectId?: string) {
        return this.articles.ragList(projectId ? Number(projectId) : undefined)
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

      /**
       * 人工修正可信度(PRD 8.1 低可信度标记的可修复路径)。
       * 审核通过、人工改写会自动加分;这里是「人已经核实过、就该是这个分」的手工入口。
       */
      @Post(':id/confidence')
      adjustConfidence(
        @Param('id', ParseIntPipe) id: number,
        @Body() dto: AdjustConfidenceDto,
        @Req() req: AuthedRequest,
      ) {
        return this.articles.adjustConfidence(id, dto, req.user?.email ?? null)
      }

      @Post(':id/publish')
      publish(@Param('id', ParseIntPipe) id: number, @Body() dto: PublishDto) {
        return this.articles.publish(id, dto.url)
      }
    }