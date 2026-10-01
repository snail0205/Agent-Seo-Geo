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
var SecretHygieneService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.SecretHygieneService = void 0;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const entities_1 = require("../entities");
const secret_box_1 = require("./secret-box");
const PREFIX_PLAIN = 'plain:';
let SecretHygieneService = SecretHygieneService_1 = class SecretHygieneService {
    constructor(modelConfigs, cmsSites) {
        this.modelConfigs = modelConfigs;
        this.cmsSites = cmsSites;
        this.logger = new common_1.Logger(SecretHygieneService_1.name);
    }
    async onApplicationBootstrap() {
        try {
            (0, secret_box_1.encryptSecret)('probe');
        }
        catch (e) {
            if (e instanceof secret_box_1.SecretKeyMissingError) {
                this.logger.warn(`${(0, secret_box_1.secretKeyMissingHint)()}存量明文凭据保持原样(仍可读取),但不会自动加密。`);
                return;
            }
            throw e;
        }
        const models = await this.migrateModelKeys();
        const sites = await this.migrateCmsSecrets();
        if (models.skipped || sites.skipped) {
            this.logger.warn(`凭据加密迁移:模型密钥 ${models.migrated} 条已加密(${models.skipped} 条失败,` +
                `下次启动会重试),站点凭证 ${sites.migrated} 条已加密(${sites.skipped} 条失败)`);
        }
        else if (models.migrated || sites.migrated) {
            this.logger.log(`凭据加密迁移完成(密钥来自 ${(0, secret_box_1.secretKeySource)()}):模型密钥 ${models.migrated} 条,站点凭证 ${sites.migrated} 条`);
        }
        else {
            this.logger.log(`凭据加密已就绪(密钥来自 ${(0, secret_box_1.secretKeySource)()}),无存量明文需要迁移`);
        }
    }
    async migrateModelKeys() {
        const rows = await this.modelConfigs.find({
            where: { apiKey: (0, typeorm_2.Not)((0, typeorm_2.IsNull)()) },
            select: { id: true, apiKey: true },
        });
        let migrated = 0;
        let skipped = 0;
        for (const row of rows) {
            const current = row.apiKey;
            if ((0, secret_box_1.isEncryptedSecret)(current))
                continue;
            const plain = current.startsWith(PREFIX_PLAIN) ? current.slice(PREFIX_PLAIN.length) : current;
            try {
                const cipher = (0, secret_box_1.encryptSecret)(plain);
                const res = await this.modelConfigs
                    .createQueryBuilder()
                    .update(entities_1.ModelConfig)
                    .set({ apiKey: cipher })
                    .where('id = :id AND api_key = :current', { id: row.id, current })
                    .execute();
                if (res.affected)
                    migrated += 1;
            }
            catch (e) {
                skipped += 1;
                this.logger.warn(`模型配置 ${row.id} 的密钥迁移失败: ${e instanceof Error ? e.message : e}`);
            }
        }
        return { migrated, skipped };
    }
    async migrateCmsSecrets() {
        const rows = await this.cmsSites.find({
            where: { secretCipher: (0, typeorm_2.Not)((0, typeorm_2.IsNull)()) },
            select: { id: true, secretCipher: true },
        });
        let migrated = 0;
        let skipped = 0;
        for (const row of rows) {
            const current = row.secretCipher;
            if ((0, secret_box_1.isEncryptedSecret)(current))
                continue;
            const plain = current.startsWith(PREFIX_PLAIN) ? current.slice(PREFIX_PLAIN.length) : current;
            try {
                const cipher = (0, secret_box_1.encryptSecret)(plain);
                const res = await this.cmsSites
                    .createQueryBuilder()
                    .update(entities_1.CmsSite)
                    .set({ secretCipher: cipher })
                    .where('id = :id AND secret_cipher = :current', { id: row.id, current })
                    .execute();
                if (res.affected)
                    migrated += 1;
            }
            catch (e) {
                skipped += 1;
                this.logger.warn(`站点配置 ${row.id} 的凭证迁移失败: ${e instanceof Error ? e.message : e}`);
            }
        }
        return { migrated, skipped };
    }
};
exports.SecretHygieneService = SecretHygieneService;
exports.SecretHygieneService = SecretHygieneService = SecretHygieneService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.ModelConfig)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.CmsSite)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], SecretHygieneService);
//# sourceMappingURL=secret-hygiene.service.js.map