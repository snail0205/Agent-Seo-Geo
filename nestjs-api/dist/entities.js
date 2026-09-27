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
Object.defineProperty(exports, "__esModule", { value: true });
exports.CmsPublishRecord = exports.CmsSite = exports.Session = exports.User = exports.Citation = exports.Competitor = exports.Backlink = exports.ModelConfig = exports.AuditReport = exports.ArticleRevision = exports.AiTask = exports.Article = exports.Keyword = exports.ProjectMember = exports.Project = void 0;
const typeorm_1 = require("typeorm");
let Project = class Project {
};
exports.Project = Project;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], Project.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 255 }),
    __metadata("design:type", String)
], Project.prototype, "name", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", Object)
], Project.prototype, "domain", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 16, default: 'en' }),
    __metadata("design:type", String)
], Project.prototype, "language", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'owner_id',
        type: 'bigint',
        nullable: true,
        transformer: {
            to: (v) => v,
            from: (v) => (v == null ? null : Number(v)),
        },
    }),
    __metadata("design:type", Object)
], Project.prototype, "ownerId", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Project.prototype, "createdAt", void 0);
exports.Project = Project = __decorate([
    (0, typeorm_1.Entity)('projects')
], Project);
let ProjectMember = class ProjectMember {
};
exports.ProjectMember = ProjectMember;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], ProjectMember.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'project_id',
        type: 'bigint',
        transformer: { to: (v) => v, from: (v) => Number(v) },
    }),
    __metadata("design:type", Number)
], ProjectMember.prototype, "projectId", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'user_id',
        type: 'bigint',
        transformer: { to: (v) => v, from: (v) => Number(v) },
    }),
    __metadata("design:type", Number)
], ProjectMember.prototype, "userId", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 16, default: 'editor' }),
    __metadata("design:type", String)
], ProjectMember.prototype, "role", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], ProjectMember.prototype, "createdAt", void 0);
exports.ProjectMember = ProjectMember = __decorate([
    (0, typeorm_1.Entity)('project_members')
], ProjectMember);
let Keyword = class Keyword {
};
exports.Keyword = Keyword;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], Keyword.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => Project, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'project_id' }),
    __metadata("design:type", Project)
], Keyword.prototype, "project", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 500 }),
    __metadata("design:type", String)
], Keyword.prototype, "keyword", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'search_volume',
        type: 'bigint',
        default: 0,
        transformer: { to: (v) => v, from: (v) => Number(v) },
    }),
    __metadata("design:type", Number)
], Keyword.prototype, "searchVolume", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'kd_score', type: 'int', default: 0 }),
    __metadata("design:type", Number)
], Keyword.prototype, "kdScore", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 32, nullable: true }),
    __metadata("design:type", Object)
], Keyword.prototype, "intent", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'cluster_id',
        type: 'bigint',
        nullable: true,
        transformer: { to: (v) => v, from: (v) => (v == null ? null : Number(v)) },
    }),
    __metadata("design:type", Object)
], Keyword.prototype, "clusterId", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'cluster_name', type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", Object)
], Keyword.prototype, "clusterName", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'cluster_similarity', type: 'double precision', nullable: true }),
    __metadata("design:type", Object)
], Keyword.prototype, "clusterSimilarity", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'priority_score', type: 'int', default: 0 }),
    __metadata("design:type", Number)
], Keyword.prototype, "priorityScore", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 16, default: 'model' }),
    __metadata("design:type", String)
], Keyword.prototype, "source", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'grounded_terms', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], Keyword.prototype, "groundedTerms", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, default: 'draft' }),
    __metadata("design:type", String)
], Keyword.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Keyword.prototype, "createdAt", void 0);
exports.Keyword = Keyword = __decorate([
    (0, typeorm_1.Entity)('keywords')
], Keyword);
let Article = class Article {
};
exports.Article = Article;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], Article.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => Project, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'project_id' }),
    __metadata("design:type", Project)
], Article.prototype, "project", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => Keyword, { onDelete: 'SET NULL' }),
    (0, typeorm_1.JoinColumn)({ name: 'keyword_id' }),
    __metadata("design:type", Object)
], Article.prototype, "keyword", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 500, nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "title", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'content_html', type: 'text', nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "contentHtml", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'outline_json', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "outlineJson", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, default: 'draft' }),
    __metadata("design:type", String)
], Article.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'model_provider', type: 'varchar', length: 32, nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "modelProvider", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'model_name', type: 'varchar', length: 128, nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "modelName", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'confidence',
        type: 'numeric',
        precision: 5,
        scale: 2,
        nullable: true,
        transformer: { to: (v) => v, from: (v) => (v == null ? null : Number(v)) },
    }),
    __metadata("design:type", Object)
], Article.prototype, "confidence", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'seo_score', type: 'int', nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "seoScore", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'ai_generated', type: 'boolean', default: false }),
    __metadata("design:type", Boolean)
], Article.prototype, "aiGenerated", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'ai_disclosure', type: 'varchar', length: 16, nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "aiDisclosure", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'ai_marked_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "aiMarkedAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'confidence_reasons', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "confidenceReasons", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'confidence_adjusted_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "confidenceAdjustedAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'confidence_adjusted_by', type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "confidenceAdjustedBy", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'review_notes', type: 'text', nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "reviewNotes", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'reviewed_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "reviewedAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'published_url', type: 'varchar', length: 2048, nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "publishedUrl", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'published_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Article.prototype, "publishedAt", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Article.prototype, "createdAt", void 0);
exports.Article = Article = __decorate([
    (0, typeorm_1.Entity)('articles')
], Article);
let AiTask = class AiTask {
};
exports.AiTask = AiTask;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], AiTask.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'task_type', length: 64 }),
    __metadata("design:type", String)
], AiTask.prototype, "taskType", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, default: 'pending' }),
    __metadata("design:type", String)
], AiTask.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 64, nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "stage", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'input_json', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "inputJson", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'output_json', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "outputJson", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'error_message', type: 'text', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "errorMessage", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'trace_id', type: 'varchar', length: 64, nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "traceId", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'model_provider', type: 'varchar', length: 32, nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "modelProvider", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'model_name', type: 'varchar', length: 128, nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "modelName", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'duration_ms', type: 'int', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "durationMs", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'fallback_count', type: 'int', default: 0 }),
    __metadata("design:type", Number)
], AiTask.prototype, "fallbackCount", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], AiTask.prototype, "progress", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'stages_json', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "stagesJson", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], AiTask.prototype, "attempts", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'updated_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "updatedAt", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], AiTask.prototype, "createdAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'started_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "startedAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'finished_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], AiTask.prototype, "finishedAt", void 0);
exports.AiTask = AiTask = __decorate([
    (0, typeorm_1.Entity)('ai_tasks')
], AiTask);
let ArticleRevision = class ArticleRevision {
};
exports.ArticleRevision = ArticleRevision;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], ArticleRevision.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'article_id',
        type: 'bigint',
        transformer: { to: (v) => v, from: (v) => Number(v) },
    }),
    __metadata("design:type", Number)
], ArticleRevision.prototype, "articleId", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'project_id',
        type: 'bigint',
        nullable: true,
        transformer: {
            to: (v) => v,
            from: (v) => (v == null ? null : Number(v)),
        },
    }),
    __metadata("design:type", Object)
], ArticleRevision.prototype, "projectId", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32 }),
    __metadata("design:type", String)
], ArticleRevision.prototype, "kind", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'stage_key', type: 'varchar', length: 128, nullable: true }),
    __metadata("design:type", Object)
], ArticleRevision.prototype, "stageKey", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 16, default: 'human' }),
    __metadata("design:type", String)
], ArticleRevision.prototype, "source", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", Object)
], ArticleRevision.prototype, "notes", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], ArticleRevision.prototype, "createdAt", void 0);
exports.ArticleRevision = ArticleRevision = __decorate([
    (0, typeorm_1.Entity)('article_revisions')
], ArticleRevision);
let AuditReport = class AuditReport {
};
exports.AuditReport = AuditReport;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], AuditReport.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => Project, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'project_id' }),
    __metadata("design:type", Project)
], AuditReport.prototype, "project", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 2048, nullable: true }),
    __metadata("design:type", Object)
], AuditReport.prototype, "url", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'audit_type', length: 32, default: 'page' }),
    __metadata("design:type", String)
], AuditReport.prototype, "auditType", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'result_json', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], AuditReport.prototype, "resultJson", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'int', default: 0 }),
    __metadata("design:type", Number)
], AuditReport.prototype, "score", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'geo_score', type: 'int', nullable: true }),
    __metadata("design:type", Object)
], AuditReport.prototype, "geoScore", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], AuditReport.prototype, "createdAt", void 0);
exports.AuditReport = AuditReport = __decorate([
    (0, typeorm_1.Entity)('audit_reports')
], AuditReport);
let ModelConfig = class ModelConfig {
};
exports.ModelConfig = ModelConfig;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], ModelConfig.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32 }),
    __metadata("design:type", String)
], ModelConfig.prototype, "provider", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'model_name', length: 128 }),
    __metadata("design:type", String)
], ModelConfig.prototype, "modelName", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'base_url', type: 'varchar', length: 512, nullable: true }),
    __metadata("design:type", Object)
], ModelConfig.prototype, "baseUrl", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'api_key', type: 'varchar', length: 512, nullable: true }),
    __metadata("design:type", Object)
], ModelConfig.prototype, "apiKey", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, default: 'chat' }),
    __metadata("design:type", String)
], ModelConfig.prototype, "capability", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'temperature',
        type: 'numeric',
        precision: 4,
        scale: 2,
        default: 0.7,
        transformer: { to: (v) => v, from: (v) => (v == null ? null : Number(v)) },
    }),
    __metadata("design:type", Object)
], ModelConfig.prototype, "temperature", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'max_tokens', type: 'int', default: 2048 }),
    __metadata("design:type", Number)
], ModelConfig.prototype, "maxTokens", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'is_default', type: 'boolean', default: false }),
    __metadata("design:type", Boolean)
], ModelConfig.prototype, "isDefault", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'is_active', type: 'boolean', default: true }),
    __metadata("design:type", Boolean)
], ModelConfig.prototype, "isActive", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], ModelConfig.prototype, "createdAt", void 0);
exports.ModelConfig = ModelConfig = __decorate([
    (0, typeorm_1.Entity)('model_configs')
], ModelConfig);
let Backlink = class Backlink {
};
exports.Backlink = Backlink;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], Backlink.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => Project, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'project_id' }),
    __metadata("design:type", Project)
], Backlink.prototype, "project", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'source_url', type: 'varchar', length: 2048 }),
    __metadata("design:type", String)
], Backlink.prototype, "sourceUrl", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'target_url', type: 'varchar', length: 2048 }),
    __metadata("design:type", String)
], Backlink.prototype, "targetUrl", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'referring_domain', type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", Object)
], Backlink.prototype, "referringDomain", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'anchor_text', type: 'text', nullable: true }),
    __metadata("design:type", Object)
], Backlink.prototype, "anchorText", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, default: 'live' }),
    __metadata("design:type", String)
], Backlink.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'first_seen_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Backlink.prototype, "firstSeenAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'last_seen_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Backlink.prototype, "lastSeenAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", Object)
], Backlink.prototype, "notes", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'last_checked_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Backlink.prototype, "lastCheckedAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'check_result', type: 'varchar', length: 32, nullable: true }),
    __metadata("design:type", Object)
], Backlink.prototype, "checkResult", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Backlink.prototype, "createdAt", void 0);
exports.Backlink = Backlink = __decorate([
    (0, typeorm_1.Entity)('backlinks')
], Backlink);
let Competitor = class Competitor {
};
exports.Competitor = Competitor;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], Competitor.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => Project, { onDelete: 'CASCADE' }),
    (0, typeorm_1.JoinColumn)({ name: 'project_id' }),
    __metadata("design:type", Project)
], Competitor.prototype, "project", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 2048 }),
    __metadata("design:type", String)
], Competitor.prototype, "url", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", Object)
], Competitor.prototype, "domain", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", Object)
], Competitor.prototype, "label", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, default: 'pending' }),
    __metadata("design:type", String)
], Competitor.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'seo_score', type: 'int', nullable: true }),
    __metadata("design:type", Object)
], Competitor.prototype, "seoScore", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'geo_score', type: 'int', nullable: true }),
    __metadata("design:type", Object)
], Competitor.prototype, "geoScore", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'word_count', type: 'int', nullable: true }),
    __metadata("design:type", Object)
], Competitor.prototype, "wordCount", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'h2_count', type: 'int', nullable: true }),
    __metadata("design:type", Object)
], Competitor.prototype, "h2Count", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'result_json', type: 'jsonb', nullable: true }),
    __metadata("design:type", Object)
], Competitor.prototype, "resultJson", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'error_message', type: 'text', nullable: true }),
    __metadata("design:type", Object)
], Competitor.prototype, "errorMessage", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'last_analyzed_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Competitor.prototype, "lastAnalyzedAt", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Competitor.prototype, "createdAt", void 0);
exports.Competitor = Competitor = __decorate([
    (0, typeorm_1.Entity)('competitors')
], Competitor);
let Citation = class Citation {
};
exports.Citation = Citation;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], Citation.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.ManyToOne)(() => Project, { onDelete: 'CASCADE', nullable: true }),
    (0, typeorm_1.JoinColumn)({ name: 'project_id' }),
    __metadata("design:type", Object)
], Citation.prototype, "project", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32 }),
    __metadata("design:type", String)
], Citation.prototype, "source", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text' }),
    __metadata("design:type", String)
], Citation.prototype, "query", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'cited_url', type: 'varchar', length: 2048, nullable: true }),
    __metadata("design:type", Object)
], Citation.prototype, "citedUrl", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'text', nullable: true }),
    __metadata("design:type", Object)
], Citation.prototype, "snippet", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32, default: 'visible' }),
    __metadata("design:type", String)
], Citation.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'found_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Citation.prototype, "foundAt", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Citation.prototype, "createdAt", void 0);
exports.Citation = Citation = __decorate([
    (0, typeorm_1.Entity)('citations')
], Citation);
let User = class User {
};
exports.User = User;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], User.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 255, unique: true }),
    __metadata("design:type", String)
], User.prototype, "email", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'password_hash', length: 255 }),
    __metadata("design:type", String)
], User.prototype, "passwordHash", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'display_name', type: 'varchar', length: 128, nullable: true }),
    __metadata("design:type", Object)
], User.prototype, "displayName", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 16, default: 'member' }),
    __metadata("design:type", String)
], User.prototype, "role", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'is_active', type: 'boolean', default: true }),
    __metadata("design:type", Boolean)
], User.prototype, "isActive", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'last_login_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], User.prototype, "lastLoginAt", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], User.prototype, "createdAt", void 0);
exports.User = User = __decorate([
    (0, typeorm_1.Entity)('users')
], User);
let Session = class Session {
};
exports.Session = Session;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], Session.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'user_id',
        type: 'bigint',
        transformer: { to: (v) => v, from: (v) => Number(v) },
    }),
    __metadata("design:type", Number)
], Session.prototype, "userId", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'token_hash', length: 64, unique: true }),
    __metadata("design:type", String)
], Session.prototype, "tokenHash", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'expires_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Session.prototype, "expiresAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'revoked_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "revokedAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'last_seen_at', type: 'timestamptz', nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "lastSeenAt", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'ip', type: 'varchar', length: 64, nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "ip", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'user_agent', type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", Object)
], Session.prototype, "userAgent", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], Session.prototype, "createdAt", void 0);
exports.Session = Session = __decorate([
    (0, typeorm_1.Entity)('sessions')
], Session);
let CmsSite = class CmsSite {
};
exports.CmsSite = CmsSite;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], CmsSite.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'project_id',
        type: 'bigint',
        transformer: { to: (v) => v, from: (v) => Number(v) },
    }),
    __metadata("design:type", Number)
], CmsSite.prototype, "projectId", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 128 }),
    __metadata("design:type", String)
], CmsSite.prototype, "name", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32 }),
    __metadata("design:type", String)
], CmsSite.prototype, "kind", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'base_url', type: 'varchar', length: 512, nullable: true }),
    __metadata("design:type", Object)
], CmsSite.prototype, "baseUrl", void 0);
__decorate([
    (0, typeorm_1.Column)({ type: 'varchar', length: 255, nullable: true }),
    __metadata("design:type", Object)
], CmsSite.prototype, "username", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'secret_cipher', type: 'varchar', length: 2048, nullable: true }),
    __metadata("design:type", Object)
], CmsSite.prototype, "secretCipher", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'default_status', length: 16, default: 'draft' }),
    __metadata("design:type", String)
], CmsSite.prototype, "defaultStatus", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'ai_disclosure', length: 16, default: 'meta' }),
    __metadata("design:type", String)
], CmsSite.prototype, "aiDisclosure", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'is_active', type: 'boolean', default: true }),
    __metadata("design:type", Boolean)
], CmsSite.prototype, "isActive", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], CmsSite.prototype, "createdAt", void 0);
exports.CmsSite = CmsSite = __decorate([
    (0, typeorm_1.Entity)('cms_sites')
], CmsSite);
let CmsPublishRecord = class CmsPublishRecord {
};
exports.CmsPublishRecord = CmsPublishRecord;
__decorate([
    (0, typeorm_1.PrimaryGeneratedColumn)(),
    __metadata("design:type", Number)
], CmsPublishRecord.prototype, "id", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'project_id',
        type: 'bigint',
        transformer: { to: (v) => v, from: (v) => Number(v) },
    }),
    __metadata("design:type", Number)
], CmsPublishRecord.prototype, "projectId", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'article_id',
        type: 'bigint',
        transformer: { to: (v) => v, from: (v) => Number(v) },
    }),
    __metadata("design:type", Number)
], CmsPublishRecord.prototype, "articleId", void 0);
__decorate([
    (0, typeorm_1.Column)({
        name: 'site_id',
        type: 'bigint',
        nullable: true,
        transformer: {
            to: (v) => v,
            from: (v) => (v == null ? null : Number(v)),
        },
    }),
    __metadata("design:type", Object)
], CmsPublishRecord.prototype, "siteId", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'site_kind', length: 32 }),
    __metadata("design:type", String)
], CmsPublishRecord.prototype, "siteKind", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'remote_id', type: 'varchar', length: 128, nullable: true }),
    __metadata("design:type", Object)
], CmsPublishRecord.prototype, "remoteId", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'remote_url', type: 'varchar', length: 2048, nullable: true }),
    __metadata("design:type", Object)
], CmsPublishRecord.prototype, "remoteUrl", void 0);
__decorate([
    (0, typeorm_1.Column)({ length: 32 }),
    __metadata("design:type", String)
], CmsPublishRecord.prototype, "status", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'error_message', type: 'text', nullable: true }),
    __metadata("design:type", Object)
], CmsPublishRecord.prototype, "errorMessage", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'disclosure', type: 'varchar', length: 16, nullable: true }),
    __metadata("design:type", Object)
], CmsPublishRecord.prototype, "disclosure", void 0);
__decorate([
    (0, typeorm_1.Column)({ name: 'duration_ms', type: 'int', nullable: true }),
    __metadata("design:type", Object)
], CmsPublishRecord.prototype, "durationMs", void 0);
__decorate([
    (0, typeorm_1.CreateDateColumn)({ name: 'created_at', type: 'timestamptz' }),
    __metadata("design:type", Date)
], CmsPublishRecord.prototype, "createdAt", void 0);
exports.CmsPublishRecord = CmsPublishRecord = __decorate([
    (0, typeorm_1.Entity)('cms_publish_records')
], CmsPublishRecord);
//# sourceMappingURL=entities.js.map