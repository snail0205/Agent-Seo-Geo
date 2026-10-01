"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
var __metadata = (this && this.__metadata) || function (k, v) {
    if (typeof Reflect === "object" && typeof Reflect.metadata === "function") return Reflect.metadata(k, v);
};
var __param = (this && this.__param) || function (paramIndex, decorator) {
    return function (target, key) { decorator(target, key, paramIndex); }
};
var _a;
Object.defineProperty(exports, "__esModule", { value: true });
exports.ArticlesController = exports.PublishDto = exports.AdjustConfidenceDto = exports.RegenerateOutlineDto = exports.ArticleReviewDto = exports.ReviewActionDto = exports.UpdateArticleDto = exports.RagClearDto = exports.RagSourceDeleteDto = exports.RagIndexTextDto = exports.RagIndexDto = exports.GeoEnhanceDto = exports.PickArticleDto = exports.CompareArticleDto = exports.CompareModelDto = exports.RegenerateStageDto = exports.GenerateArticleDto = exports.OutlineDto = void 0;
const common_1 = require("@nestjs/common");
const class_transformer_1 = require("class-transformer");
const class_validator_1 = require("class-validator");
const to_boolean_decorator_1 = require("../../common/to-boolean.decorator");
const tasks_service_1 = require("../tasks/tasks.service");
const articles_service_1 = require("./articles.service");
class OutlineDto {
}
exports.OutlineDto = OutlineDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], OutlineDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], OutlineDto.prototype, "intent", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], OutlineDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], OutlineDto.prototype, "with_rag", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], OutlineDto.prototype, "async", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], OutlineDto.prototype, "persist", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], OutlineDto.prototype, "keyword_id", void 0);
class GenerateArticleDto {
}
exports.GenerateArticleDto = GenerateArticleDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], GenerateArticleDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], GenerateArticleDto.prototype, "outline", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    __metadata("design:type", Array)
], GenerateArticleDto.prototype, "context_chunks", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], GenerateArticleDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], GenerateArticleDto.prototype, "keyword_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], GenerateArticleDto.prototype, "article_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], GenerateArticleDto.prototype, "staged", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], GenerateArticleDto.prototype, "with_rag", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], GenerateArticleDto.prototype, "async", void 0);
class RegenerateStageDto {
}
exports.RegenerateStageDto = RegenerateStageDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], RegenerateStageDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], RegenerateStageDto.prototype, "outline", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], RegenerateStageDto.prototype, "stage_key", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    __metadata("design:type", Array)
], RegenerateStageDto.prototype, "context_chunks", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RegenerateStageDto.prototype, "provider", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RegenerateStageDto.prototype, "model", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RegenerateStageDto.prototype, "with_rag", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], RegenerateStageDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], RegenerateStageDto.prototype, "article_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RegenerateStageDto.prototype, "async", void 0);
class CompareModelDto {
}
exports.CompareModelDto = CompareModelDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CompareModelDto.prototype, "provider", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CompareModelDto.prototype, "model", void 0);
class CompareArticleDto {
}
exports.CompareArticleDto = CompareArticleDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], CompareArticleDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], CompareArticleDto.prototype, "outline", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsArray)(),
    __metadata("design:type", Array)
], CompareArticleDto.prototype, "context_chunks", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CompareArticleDto.prototype, "with_rag", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], CompareArticleDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.ValidateNested)({ each: true }),
    (0, class_transformer_1.Type)(() => CompareModelDto),
    __metadata("design:type", Array)
], CompareArticleDto.prototype, "models", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], CompareArticleDto.prototype, "async", void 0);
class PickArticleDto {
}
exports.PickArticleDto = PickArticleDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], PickArticleDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], PickArticleDto.prototype, "outline", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], PickArticleDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], PickArticleDto.prototype, "provider", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], PickArticleDto.prototype, "model", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], PickArticleDto.prototype, "html", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], PickArticleDto.prototype, "with_rag", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsObject)(),
    __metadata("design:type", Object)
], PickArticleDto.prototype, "seo", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], PickArticleDto.prototype, "async", void 0);
class GeoEnhanceDto {
}
exports.GeoEnhanceDto = GeoEnhanceDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], GeoEnhanceDto.prototype, "html", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], GeoEnhanceDto.prototype, "url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], GeoEnhanceDto.prototype, "keyword", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], GeoEnhanceDto.prototype, "provider", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], GeoEnhanceDto.prototype, "model", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], GeoEnhanceDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], GeoEnhanceDto.prototype, "async", void 0);
class RagIndexDto {
}
exports.RagIndexDto = RagIndexDto;
__decorate([
    (0, class_validator_1.IsArray)(),
    (0, class_validator_1.IsString)({ each: true }),
    (0, class_validator_1.ArrayNotEmpty)(),
    __metadata("design:type", Array)
], RagIndexDto.prototype, "urls", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], RagIndexDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RagIndexDto.prototype, "async", void 0);
class RagIndexTextDto {
}
exports.RagIndexTextDto = RagIndexTextDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], RagIndexTextDto.prototype, "source_name", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], RagIndexTextDto.prototype, "text", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], RagIndexTextDto.prototype, "project_id", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RagIndexTextDto.prototype, "async", void 0);
class RagSourceDeleteDto {
}
exports.RagSourceDeleteDto = RagSourceDeleteDto;
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    __metadata("design:type", String)
], RagSourceDeleteDto.prototype, "source_url", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], RagSourceDeleteDto.prototype, "project_id", void 0);
class RagClearDto {
}
exports.RagClearDto = RagClearDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    __metadata("design:type", Number)
], RagClearDto.prototype, "project_id", void 0);
class UpdateArticleDto {
}
exports.UpdateArticleDto = UpdateArticleDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateArticleDto.prototype, "title", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateArticleDto.prototype, "content_html", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateArticleDto.prototype, "review_notes", void 0);
class ReviewActionDto {
}
exports.ReviewActionDto = ReviewActionDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], ReviewActionDto.prototype, "note", void 0);
class ArticleReviewDto {
}
exports.ArticleReviewDto = ArticleReviewDto;
__decorate([
    (0, class_validator_1.IsIn)(['approve', 'reject', 'rollback']),
    __metadata("design:type", String)
], ArticleReviewDto.prototype, "action", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], ArticleReviewDto.prototype, "note", void 0);
class RegenerateOutlineDto {
}
exports.RegenerateOutlineDto = RegenerateOutlineDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], RegenerateOutlineDto.prototype, "intent", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RegenerateOutlineDto.prototype, "with_rag", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, to_boolean_decorator_1.ToBoolean)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], RegenerateOutlineDto.prototype, "async", void 0);
class AdjustConfidenceDto {
}
exports.AdjustConfidenceDto = AdjustConfidenceDto;
__decorate([
    (0, class_transformer_1.Type)(() => Number),
    (0, class_validator_1.IsInt)(),
    (0, class_validator_1.Min)(0),
    (0, class_validator_1.Max)(100),
    __metadata("design:type", Number)
], AdjustConfidenceDto.prototype, "confidence", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.IsNotEmpty)(),
    (0, class_validator_1.MinLength)(4),
    __metadata("design:type", String)
], AdjustConfidenceDto.prototype, "note", void 0);
class PublishDto {
}
exports.PublishDto = PublishDto;
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], PublishDto.prototype, "url", void 0);
let ArticlesController = class ArticlesController {
    constructor(articles, tasks) {
        this.articles = articles;
        this.tasks = tasks;
    }
    enqueue(taskType, dto, projectId) {
        const { async: _asyncFlag, ...payload } = dto;
        return this.tasks.enqueue({ task_type: taskType, payload, project_id: projectId });
    }
    list(projectId) {
        return this.articles.list(projectId ? Number(projectId) : undefined);
    }
    findOne(id) {
        return this.articles.findOne(id);
    }
    outline(dto) {
        if (dto.async)
            return this.enqueue('outline_generate', { ...dto }, dto.project_id);
        return this.articles.generateOutline(dto);
    }
    create(dto) {
        if (dto.async)
            return this.enqueue('article_generate', { ...dto }, dto.project_id);
        return this.articles.generateArticle(dto);
    }
    compare(dto) {
        if (dto.async)
            return this.enqueue('article_compare', { ...dto }, dto.project_id);
        return this.articles.compare(dto);
    }
    pick(dto) {
        if (dto.async)
            return this.enqueue('article_pick', { ...dto }, dto.project_id);
        return this.articles.pick(dto);
    }
    regenerateStage(dto) {
        if (dto.async)
            return this.enqueue('article_stage_regen', { ...dto }, dto.project_id);
        return this.articles.regenerateStage(dto);
    }
    geoEnhance(dto) {
        if (dto.async)
            return this.enqueue('geo_enhance', { ...dto }, dto.project_id);
        return this.articles.geoEnhance(dto);
    }
    ragIndex(dto) {
        if (dto.async)
            return this.enqueue('rag_index', { ...dto }, dto.project_id);
        return this.articles.ragIndex(dto);
    }
    ragIndexText(dto) {
        if (dto.async)
            return this.enqueue('rag_index', { ...dto }, dto.project_id);
        return this.articles.ragIndexText(dto);
    }
    ragDeleteSource(dto) {
        return this.articles.ragDeleteSource(dto);
    }
    ragClear(dto) {
        return this.articles.ragClear(dto.project_id);
    }
    ragList(projectId) {
        return this.articles.ragList(projectId ? Number(projectId) : undefined);
    }
    update(id, dto) {
        return this.articles.update(id, dto);
    }
    remove(id) {
        return this.articles.remove(id);
    }
    submit(id) {
        return this.articles.submitReview(id);
    }
    approve(id, dto) {
        return this.articles.approve(id, dto.note);
    }
    reject(id, dto) {
        return this.articles.reject(id, dto.note ?? '');
    }
    review(id, dto) {
        switch (dto.action) {
            case 'approve':
                return this.articles.approve(id, dto.note);
            case 'reject':
                return this.articles.reject(id, dto.note ?? '');
            case 'rollback':
                return this.articles.rollback(id, dto.note);
            default:
                throw new common_1.BadRequestException(`不支持的审核动作: ${String(dto.action)}`);
        }
    }
    rollback(id, dto) {
        return this.articles.rollback(id, dto.note);
    }
    async regenerateOutline(id, dto) {
        if (dto.async) {
            const article = await this.articles.findOne(id);
            return this.enqueue('article_outline_regen', { article_id: id, intent: dto.intent, with_rag: dto.with_rag }, article.project?.id);
        }
        return this.articles.regenerateOutlineForArticle(id, dto);
    }
    adjustConfidence(id, dto, req) {
        return this.articles.adjustConfidence(id, dto, req.user?.email ?? null);
    }
    publish(id, dto) {
        return this.articles.publish(id, dto.url);
    }
};
exports.ArticlesController = ArticlesController;
__decorate([
    (0, common_1.Get)(),
    __param(0, (0, common_1.Query)('project_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "list", null);
__decorate([
    (0, common_1.Get)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "findOne", null);
__decorate([
    (0, common_1.Post)('outline'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [OutlineDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "outline", null);
__decorate([
    (0, common_1.Post)(),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [GenerateArticleDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "create", null);
__decorate([
    (0, common_1.Post)('compare'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [CompareArticleDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "compare", null);
__decorate([
    (0, common_1.Post)('pick'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [PickArticleDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "pick", null);
__decorate([
    (0, common_1.Post)('regenerate-stage'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [RegenerateStageDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "regenerateStage", null);
__decorate([
    (0, common_1.Post)('geo-enhance'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [GeoEnhanceDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "geoEnhance", null);
__decorate([
    (0, common_1.Post)('rag/index'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [RagIndexDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "ragIndex", null);
__decorate([
    (0, common_1.Post)('rag/index-text'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [RagIndexTextDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "ragIndexText", null);
__decorate([
    (0, common_1.Post)('rag/delete-source'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [RagSourceDeleteDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "ragDeleteSource", null);
__decorate([
    (0, common_1.Post)('rag/clear'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [RagClearDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "ragClear", null);
__decorate([
    (0, common_1.Get)('rag/list'),
    __param(0, (0, common_1.Query)('project_id')),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [String]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "ragList", null);
__decorate([
    (0, common_1.Patch)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, UpdateArticleDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "update", null);
__decorate([
    (0, common_1.Delete)(':id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "remove", null);
__decorate([
    (0, common_1.Post)(':id/submit'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "submit", null);
__decorate([
    (0, common_1.Post)(':id/approve'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, ReviewActionDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "approve", null);
__decorate([
    (0, common_1.Post)(':id/reject'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, ReviewActionDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "reject", null);
__decorate([
    (0, common_1.Post)(':id/review'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, ArticleReviewDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "review", null);
__decorate([
    (0, common_1.Post)(':id/rollback'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, ReviewActionDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "rollback", null);
__decorate([
    (0, common_1.Post)(':id/outline'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, RegenerateOutlineDto]),
    __metadata("design:returntype", Promise)
], ArticlesController.prototype, "regenerateOutline", null);
__decorate([
    (0, common_1.Post)(':id/confidence'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, AdjustConfidenceDto, typeof (_a = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _a : Object]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "adjustConfidence", null);
__decorate([
    (0, common_1.Post)(':id/publish'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, PublishDto]),
    __metadata("design:returntype", void 0)
], ArticlesController.prototype, "publish", null);
exports.ArticlesController = ArticlesController = __decorate([
    (0, common_1.Controller)('articles'),
    __metadata("design:paramtypes", [articles_service_1.ArticlesService,
        tasks_service_1.TasksService])
], ArticlesController);
//# sourceMappingURL=articles.controller.js.map