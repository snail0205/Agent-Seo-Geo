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
var CmsService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.CmsService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../../entities");
const secret_box_1 = require("../../common/secret-box");
const ai_disclosure_1 = require("../../common/ai-disclosure");
const cms_publishers_1 = require("./cms-publishers");
let CmsService = CmsService_1 = class CmsService {
    constructor(sites, records, articles) {
        this.sites = sites;
        this.records = records;
        this.articles = articles;
        this.logger = new common_1.Logger(CmsService_1.name);
    }
    onModuleInit() {
        if ((0, secret_box_1.secretStorageMode)() === 'plaintext') {
            this.logger.warn(`未配置 ${(0, secret_box_1.secretKeyMissingHint)()}现有明文凭证仍可读取,但新的站点凭证/模型密钥将被拒绝保存。`);
        }
        else {
            this.logger.log(`凭证加密已启用(密钥来自 ${(0, secret_box_1.secretKeySource)()})`);
        }
    }
    encryptSecretOrFail(plain) {
        try {
            return (0, secret_box_1.encryptSecret)(plain);
        }
        catch (e) {
            if (e instanceof secret_box_1.SecretKeyMissingError)
                throw new common_1.ServiceUnavailableException((0, secret_box_1.secretKeyMissingHint)());
            throw e;
        }
    }
    async listSites(projectId) {
        const rows = await this.sites.find({ where: { projectId }, order: { id: 'ASC' } });
        return rows.map((r) => this.toView(r));
    }
    async createSite(projectId, dto) {
        this.assertKind(dto.kind);
        const name = (dto.name || '').trim();
        if (!name)
            throw new common_1.BadRequestException('站点名称不能为空');
        if (await this.sites.findOne({ where: { projectId, name } })) {
            throw new common_1.ConflictException('同名站点已存在');
        }
        const saved = await this.sites.save(this.sites.create({
            projectId,
            name,
            kind: dto.kind,
            baseUrl: dto.base_url?.trim() || null,
            username: dto.username?.trim() || null,
            secretCipher: this.encryptSecretOrFail(dto.secret),
            defaultStatus: dto.default_status === 'publish' ? 'publish' : 'draft',
            aiDisclosure: (0, ai_disclosure_1.normalizeAiDisclosure)(dto.ai_disclosure),
            isActive: true,
        }));
        return this.toView(saved);
    }
    async updateSite(id, dto) {
        const site = await this.sites.findOne({ where: { id } });
        if (!site)
            throw new common_1.NotFoundException('站点不存在');
        if (dto.name !== undefined)
            site.name = dto.name.trim();
        if (dto.base_url !== undefined)
            site.baseUrl = dto.base_url.trim() || null;
        if (dto.username !== undefined)
            site.username = dto.username.trim() || null;
        if (dto.secret !== undefined)
            site.secretCipher = this.encryptSecretOrFail(dto.secret);
        if (dto.default_status !== undefined)
            site.defaultStatus = dto.default_status === 'publish' ? 'publish' : 'draft';
        if (dto.ai_disclosure !== undefined)
            site.aiDisclosure = (0, ai_disclosure_1.normalizeAiDisclosure)(dto.ai_disclosure, site.aiDisclosure);
        if (dto.is_active !== undefined)
            site.isActive = dto.is_active;
        return this.toView(await this.sites.save(site));
    }
    async removeSite(id) {
        const site = await this.sites.findOne({ where: { id } });
        if (!site)
            throw new common_1.NotFoundException('站点不存在');
        await this.sites.remove(site);
        return { id };
    }
    async testSite(id) {
        const site = await this.loadConfig(id);
        const outcome = await (0, cms_publishers_1.publisherFor)(site.kind).test(site);
        this.logger.log(`站点连接测试 #${id}(${site.kind}):${outcome.ok ? '通过' : '失败'} - ${outcome.message}`);
        return { siteId: id, kind: site.kind, ...outcome };
    }
    async siteDisclosure(id) {
        const site = await this.loadConfig(id);
        const mode = (0, ai_disclosure_1.normalizeAiDisclosure)(site.aiDisclosure);
        return { siteId: id, aiDisclosure: mode, label: ai_disclosure_1.AI_DISCLOSURE_LABELS[mode] };
    }
    async publishArticle(input) {
        const article = await this.articles.findOne({
            where: { id: input.articleId },
            relations: { project: true, keyword: true },
        });
        if (!article)
            throw new common_1.NotFoundException('文章不存在');
        if (!article.contentHtml?.trim())
            throw new common_1.BadRequestException('文章正文为空,不能发布');
        if (!['approved', 'published'].includes(article.status)) {
            throw new common_1.BadRequestException(`当前状态「${article.status}」不允许发布(需先审核通过)`);
        }
        const site = await this.loadConfig(input.siteId);
        const projectId = article.project?.id ?? null;
        if (projectId == null)
            throw new common_1.BadRequestException('文章缺少项目归属,无法发布');
        const generated = article.aiGenerated === true;
        const mode = generated
            ? (0, ai_disclosure_1.normalizeAiDisclosure)(input.ai_disclosure, (0, ai_disclosure_1.normalizeAiDisclosure)(site.aiDisclosure))
            : 'none';
        const lowConfidence = article.confidence != null && Number(article.confidence) <= ai_disclosure_1.LOW_CONFIDENCE_THRESHOLD;
        const disclosure = (0, ai_disclosure_1.injectAiDisclosure)(article.contentHtml, mode, {
            generatedAt: article.createdAt,
            confidence: article.confidence,
            lowConfidence,
        });
        const outline = (article.outlineJson ?? {});
        const payload = {
            articleId: article.id,
            title: article.title?.trim() || (article.keyword?.keyword ?? `Article ${article.id}`),
            html: disclosure.html,
            slug: input.slug?.trim() || this.slugify(article.title, article.keyword?.keyword, article.id),
            status: input.status ?? (site.defaultStatus === 'publish' ? 'publish' : 'draft'),
            excerpt: outline.meta_description ?? null,
            ai: generated
                ? {
                    generated: true,
                    disclosure: disclosure.applied,
                    confidence: article.confidence != null ? Number(article.confidence) : null,
                    lowConfidence,
                }
                : null,
        };
        const started = Date.now();
        try {
            const outcome = await (0, cms_publishers_1.publisherFor)(site.kind).publish(site, payload);
            const durationMs = Date.now() - started;
            if (payload.status === 'publish') {
                await this.articles.update(article.id, {
                    status: 'published',
                    publishedUrl: outcome.remoteUrl ?? null,
                    publishedAt: new Date(),
                });
            }
            else if (outcome.remoteUrl) {
                await this.articles.update(article.id, { publishedUrl: outcome.remoteUrl });
            }
            if (generated && disclosure.applied !== 'none') {
                await this.articles.update(article.id, {
                    aiDisclosure: disclosure.applied,
                    aiMarkedAt: new Date(),
                });
            }
            const record = await this.records.save(this.records.create({
                projectId,
                articleId: article.id,
                siteId: site.id,
                siteKind: site.kind,
                remoteId: outcome.remoteId,
                remoteUrl: outcome.remoteUrl,
                status: 'success',
                disclosure: generated ? disclosure.applied : null,
                durationMs,
            }));
            this.logger.log(`发布成功:文章 #${article.id} → ${site.kind}#${site.id}(${payload.status})` +
                (generated ? `,AI 披露=${disclosure.applied}${disclosure.markers.length ? ` [${disclosure.markers.join(',')}]` : ''}` : ',非 AI 生成,不标注'));
            return {
                recordId: record.id,
                status: 'success',
                site: { id: site.id, name: site.name, kind: site.kind },
                remoteId: outcome.remoteId,
                remoteUrl: outcome.remoteUrl,
                articleStatus: payload.status === 'publish' ? 'published' : article.status,
                durationMs,
                ai: {
                    generated,
                    disclosure: generated ? disclosure.applied : 'none',
                    disclosureLabel: generated ? ai_disclosure_1.AI_DISCLOSURE_LABELS[disclosure.applied] : '非 AI 生成,未标注',
                    markers: disclosure.markers,
                    alreadyMarked: disclosure.alreadyMarked,
                    confidence: article.confidence != null ? Number(article.confidence) : null,
                    lowConfidence,
                    note: generated && site.kind === 'wordpress' && disclosure.applied !== 'visible' && disclosure.applied !== 'none'
                        ? 'WordPress 会把标记写进正文(不进 <head>):如需头部元数据请用主题/插件或 SEO 插件字段;' +
                            '要人可读的披露建议选「meta + 正文可见声明」。'
                        : null,
                },
            };
        }
        catch (e) {
            const message = e instanceof Error ? e.message : String(e);
            const durationMs = Date.now() - started;
            await this.records.save(this.records.create({
                projectId,
                articleId: article.id,
                siteId: site.id,
                siteKind: site.kind,
                status: 'failed',
                errorMessage: message,
                disclosure: generated ? disclosure.applied : null,
                durationMs,
            }));
            this.logger.warn(`发布失败:文章 #${article.id} → ${site.kind}#${site.id}:${message}`);
            throw new common_1.BadGatewayException(`发布失败(${site.kind}):${message}`);
        }
    }
    async articleRecords(articleId) {
        return this.records.find({ where: { articleId }, order: { id: 'DESC' }, take: 50 });
    }
    async projectRecords(projectId, limit = 50) {
        return this.records.find({ where: { projectId }, order: { id: 'DESC' }, take: Math.min(limit, 200) });
    }
    assertKind(kind) {
        if (!cms_publishers_1.PUBLISHER_KINDS.includes(kind)) {
            throw new common_1.BadRequestException(`不支持的站点类型:${kind}(可选 ${cms_publishers_1.PUBLISHER_KINDS.join(' / ')})`);
        }
    }
    async loadConfig(id) {
        const site = await this.sites.findOne({ where: { id } });
        if (!site)
            throw new common_1.NotFoundException('站点不存在');
        if (!site.isActive)
            throw new common_1.BadRequestException(`站点「${site.name}」已停用`);
        let secret = null;
        try {
            secret = (0, secret_box_1.decryptSecret)(site.secretCipher);
        }
        catch (e) {
            throw new common_1.BadRequestException(`站点「${site.name}」凭证无法解密(${e instanceof Error ? e.message : e})。` +
                '请确认 CMS_SECRET_KEY 未变更,或重新填写密钥。');
        }
        return {
            id: site.id,
            name: site.name,
            kind: site.kind,
            baseUrl: site.baseUrl,
            username: site.username,
            secret,
            defaultStatus: site.defaultStatus,
            aiDisclosure: site.aiDisclosure,
        };
    }
    slugify(title, keyword, id) {
        const source = (title || keyword || '').toLowerCase();
        const slug = source
            .replace(/[^a-z0-9\s-]/g, ' ')
            .trim()
            .replace(/\s+/g, '-')
            .replace(/-+/g, '-')
            .slice(0, 80)
            .replace(/^-|-$/g, '');
        return slug || `article-${id}`;
    }
    toView(row) {
        return {
            id: row.id,
            projectId: row.projectId,
            name: row.name,
            kind: row.kind,
            baseUrl: row.baseUrl,
            username: row.username,
            hasSecret: !!row.secretCipher,
            defaultStatus: row.defaultStatus,
            aiDisclosure: (0, ai_disclosure_1.normalizeAiDisclosure)(row.aiDisclosure),
            isActive: row.isActive,
            createdAt: row.createdAt,
        };
    }
};
exports.CmsService = CmsService;
exports.CmsService = CmsService = CmsService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.CmsSite)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.CmsPublishRecord)),
    __param(2, (0, typeorm_1.InjectRepository)(entities_1.Article)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository,
        typeorm_2.Repository])
], CmsService);
//# sourceMappingURL=cms.service.js.map