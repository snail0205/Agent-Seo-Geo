import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req, BadRequestException } from '@nestjs/common'
import { Type } from 'class-transformer'
import { ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Max, Min, MinLength, ValidateNested } from 'class-validator'
import type { Request } from 'express'
import { ToBoolean } from '../../common/to-boolean.decorator'
import type { AuthUser } from '../auth/auth.service'
import { TasksService } from '../tasks/tasks.service'
import { ArticlesService } from './articles.service'

type AuthedRequest = Request & { user?: AuthUser }

    /*
     * 长耗时入口的公共开关(PRD 4:统一异步化)。
     *
     * async=false(默认)保持既有同步语义,响应里直接带结果 —— 短任务与老前端不受影响;
     * async=true 则只入队并立刻返回 { taskId, streamUrl },执行与进度走 worker + SSE。
     * 之所以保留同步:PRD 要求的是"长耗时任务"异步,而不是"所有任务"异步;而且并非
     * 所有调用方都愿意改成"提交 + 订阅"两段式。
     *
     * 每个 DTO 都显式声明该字段而不是抽基类:全局 ValidationPipe 开了 whitelist,
     * 少声明一处就会被静默剥离,表现为"传了 async=true 却还是同步跑"。
     */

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
      @ToBoolean()
      @IsBoolean()
      with_rag?: boolean

      @IsOptional()
      @ToBoolean()
      @IsBoolean()
      async?: boolean

      /**
       * true = 大纲落库为 outline_review 文章,等人工确认后才生成正文(PRD 7.4)。
       * 返回里会带 articleId,前端据此进入大纲审核动作。
       */
      @IsOptional()
      @ToBoolean()
      @IsBoolean()
      persist?: boolean

      @IsOptional()
      @Type(() => Number)
      @IsInt()
      keyword_id?: number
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

      /**
       * 就地生成:把正文写进这篇已有文章(确认大纲后的 draft),而不是新建一行。
       * 与 project_id 一并传(ProjectScopeGuard 靠它判 ACL;service 会核对文章归属)。
       */
      @IsOptional()
      @Type(() => Number)
      @IsInt()
      article_id?: number

      @IsOptional()
      @ToBoolean()
      @IsBoolean()
      staged?: boolean

      @IsOptional()
      @ToBoolean()
      @IsBoolean()
      with_rag?: boolean

      @IsOptional()
      @ToBoolean()
      @IsBoolean()
      async?: boolean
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
      @ToBoolean()
      @IsBoolean()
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

      @IsOptional()
      @ToBoolean()
      @IsBoolean()
      async?: boolean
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
        @ToBoolean()
        @IsBoolean()
        with_rag?: boolean

        @IsOptional()
        @Type(() => Number)
        @IsInt()
        project_id?: number

        @IsArray()
        @ValidateNested({ each: true })
        @Type(() => CompareModelDto)
        models: CompareModelDto[]

        @IsOptional()
        @ToBoolean()
        @IsBoolean()
        async?: boolean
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

        @IsOptional()
        @ToBoolean()
        @IsBoolean()
        async?: boolean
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

          @IsOptional()
          @ToBoolean()
          @IsBoolean()
          async?: boolean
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

        @IsOptional()
        @ToBoolean()
        @IsBoolean()
        async?: boolean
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

        @IsOptional()
        @ToBoolean()
        @IsBoolean()
        async?: boolean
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

    /**
     * 审核门的统一动作入口(PRD 7.4)。
     *
     * 任务中心手上只有任务行,要让它一次调用就能"继续 / 驳回 / 回退",
     * 而不是让前端自己按状态挑三个端点。动作本身仍然由 ArticlesService 的状态机裁决,
     * 非法组合会照旧被 400 拦住。
     */
    export class ArticleReviewDto {
      @IsIn(['approve', 'reject', 'rollback'])
      action: 'approve' | 'reject' | 'rollback'

      @IsOptional()
      @IsString()
      note?: string
    }

    /** 在大纲节点重做大纲(回退之后的"再试一次") */
    export class RegenerateOutlineDto {
      @IsOptional()
      @IsString()
      intent?: string

      @IsOptional()
      @ToBoolean()
      @IsBoolean()
      with_rag?: boolean

      /** true = 只入队,大纲重做交给 worker(与其它生成入口一致) */
      @IsOptional()
      @ToBoolean()
      @IsBoolean()
      async?: boolean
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
      constructor(
        private readonly articles: ArticlesService,
        private readonly tasks: TasksService,
      ) {}

      /**
       * 长任务异步通道:只入队,立刻返回任务句柄(PRD 4)。
       * 与同步路径共用同一套 service 方法,worker 侧只是换了个进程执行,
       * 所以两条路径的落库、进度、可信度语义完全一致。
       */
      private enqueue(taskType: string, dto: Record<string, unknown>, projectId?: number) {
        const { async: _asyncFlag, ...payload } = dto
        return this.tasks.enqueue({ task_type: taskType, payload, project_id: projectId })
      }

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
        if (dto.async) return this.enqueue('outline_generate', { ...dto }, dto.project_id)
        return this.articles.generateOutline(dto)
      }

      @Post()
      create(@Body() dto: GenerateArticleDto) {
        if (dto.async) return this.enqueue('article_generate', { ...dto }, dto.project_id)
        return this.articles.generateArticle(dto)
      }
      @Post('compare')
      compare(@Body() dto: CompareArticleDto) {
        if (dto.async) return this.enqueue('article_compare', { ...dto }, dto.project_id)
        return this.articles.compare(dto)
      }

      @Post('pick')
      pick(@Body() dto: PickArticleDto) {
        if (dto.async) return this.enqueue('article_pick', { ...dto }, dto.project_id)
        return this.articles.pick(dto)
      }

      @Post('regenerate-stage')
      regenerateStage(@Body() dto: RegenerateStageDto) {
        if (dto.async) return this.enqueue('article_stage_regen', { ...dto }, dto.project_id)
        return this.articles.regenerateStage(dto)
      }

      @Post('geo-enhance')
      geoEnhance(@Body() dto: GeoEnhanceDto) {
        if (dto.async) return this.enqueue('geo_enhance', { ...dto }, dto.project_id)
        return this.articles.geoEnhance(dto)
      }

      @Post('rag/index')
      ragIndex(@Body() dto: RagIndexDto) {
        if (dto.async) return this.enqueue('rag_index', { ...dto }, dto.project_id)
        return this.articles.ragIndex(dto)
      }

      @Post('rag/index-text')
      ragIndexText(@Body() dto: RagIndexTextDto) {
        if (dto.async) return this.enqueue('rag_index', { ...dto }, dto.project_id)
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
       * 审核门统一动作:approve(继续/通过)、reject(驳回)、rollback(回退到上一节点)。
       * 任务中心的待审核任务与文章库共用这一个入口。
       */
      @Post(':id/review')
      review(@Param('id', ParseIntPipe) id: number, @Body() dto: ArticleReviewDto) {
        switch (dto.action) {
          case 'approve':
            return this.articles.approve(id, dto.note)
          case 'reject':
            return this.articles.reject(id, dto.note ?? '')
          case 'rollback':
            return this.articles.rollback(id, dto.note)
          default:
            // @IsIn 已经挡在前面,这里只是让类型收敛
            throw new BadRequestException(`不支持的审核动作: ${String(dto.action)}`)
        }
      }

      @Post(':id/rollback')
      rollback(@Param('id', ParseIntPipe) id: number, @Body() dto: ReviewActionDto) {
        return this.articles.rollback(id, dto.note)
      }

      /** 大纲节点重做(PRD 7.4 回退之后的再生成) */
      @Post(':id/outline')
      async regenerateOutline(@Param('id', ParseIntPipe) id: number, @Body() dto: RegenerateOutlineDto) {
        // 与其它生成入口同一套:async=true 只入队,重做大纲不再阻塞请求
        if (dto.async) {
          // 项目归属按文章反查,与 sync 路径 regenerateOutlineForArticle 的口径一致:
          // 缺了它任务 input_json.project_id 为空 —— 项目任务中心看不到、成员查详情 403
          const article = await this.articles.findOne(id)
          return this.enqueue(
            'article_outline_regen',
            { article_id: id, intent: dto.intent, with_rag: dto.with_rag },
            article.project?.id,
          )
        }
        return this.articles.regenerateOutlineForArticle(id, dto)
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