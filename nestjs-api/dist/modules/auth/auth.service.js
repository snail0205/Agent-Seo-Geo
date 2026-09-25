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
var AuthService_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthService = void 0;
exports.sessionCookieName = sessionCookieName;
const common_1 = require("@nestjs/common");
const typeorm_1 = require("@nestjs/typeorm");
const typeorm_2 = require("typeorm");
const crypto_1 = require("crypto");
const entities_1 = require("../../entities");
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const MIN_PASSWORD_LENGTH = 8;
function sessionCookieName() {
    return process.env.SESSION_COOKIE_NAME || 'seogeo_session';
}
let AuthService = AuthService_1 = class AuthService {
    constructor(users, sessions) {
        this.users = users;
        this.sessions = sessions;
        this.logger = new common_1.Logger(AuthService_1.name);
        this.loginFailures = new Map();
    }
    get sessionTtlMs() {
        const days = Number(process.env.SESSION_TTL_DAYS || 7);
        return (Number.isFinite(days) && days > 0 ? days : 7) * 24 * 60 * 60 * 1000;
    }
    async onModuleInit() {
        if (process.env.AUTH_DEV_BYPASS === 'true') {
            this.logger.warn('AUTH_DEV_BYPASS=true:X-Dev-Token 可绕过登录(仅限开发期)。生产环境务必设为 false。');
        }
        const count = await this.users.count();
        if (count > 0)
            return;
        const email = (process.env.BOOTSTRAP_ADMIN_EMAIL || '').trim();
        const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || '';
        if (!email || !password) {
            this.logger.warn('当前没有任何用户,且未配置 BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD。' +
                '请在登录页使用「首次初始化」创建管理员,或设置这两个环境变量后重启。');
            return;
        }
        try {
            await this.createUser({ email, password, role: 'admin', displayName: 'Administrator' });
            this.logger.log(`已创建初始管理员:${email}(来自 BOOTSTRAP_ADMIN_EMAIL)`);
        }
        catch (e) {
            this.logger.error(`初始管理员创建失败:${e instanceof Error ? e.message : e}`);
        }
    }
    assertNotThrottled(key) {
        const rec = this.loginFailures.get(key);
        if (!rec)
            return;
        if (Date.now() - rec.firstAt > AuthService_1.FAIL_WINDOW_MS) {
            this.loginFailures.delete(key);
            return;
        }
        if (rec.count >= AuthService_1.FAIL_LIMIT) {
            const minutes = Math.max(1, Math.ceil((AuthService_1.FAIL_WINDOW_MS - (Date.now() - rec.firstAt)) / 60000));
            throw new common_1.HttpException(`登录失败次数过多,请 ${minutes} 分钟后再试`, 429);
        }
    }
    recordLoginFailure(key) {
        const rec = this.loginFailures.get(key);
        if (!rec || Date.now() - rec.firstAt > AuthService_1.FAIL_WINDOW_MS) {
            this.loginFailures.set(key, { count: 1, firstAt: Date.now() });
            return;
        }
        rec.count += 1;
    }
    hashPassword(password) {
        const salt = (0, crypto_1.randomBytes)(16);
        const key = (0, crypto_1.scryptSync)(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P });
        return [
            'scrypt',
            SCRYPT_N,
            SCRYPT_R,
            SCRYPT_P,
            salt.toString('base64'),
            key.toString('base64'),
        ].join('$');
    }
    verifyPassword(password, stored) {
        const parts = (stored || '').split('$');
        if (parts.length !== 6 || parts[0] !== 'scrypt')
            return false;
        const [, n, r, p, saltB64, hashB64] = parts;
        try {
            const salt = Buffer.from(saltB64, 'base64');
            const expected = Buffer.from(hashB64, 'base64');
            const actual = (0, crypto_1.scryptSync)(password, salt, expected.length, {
                N: Number(n),
                r: Number(r),
                p: Number(p),
            });
            return actual.length === expected.length && (0, crypto_1.timingSafeEqual)(actual, expected);
        }
        catch {
            return false;
        }
    }
    hashToken(token) {
        return (0, crypto_1.createHash)('sha256').update(token).digest('hex');
    }
    async login(input) {
        const email = (input.email || '').trim().toLowerCase();
        if (!email || !input.password)
            throw new common_1.BadRequestException('请输入邮箱与密码');
        const throttleKey = `${email}|${input.ip ?? '-'}`;
        this.assertNotThrottled(throttleKey);
        const user = await this.users.findOne({ where: { email } });
        const invalid = new common_1.UnauthorizedException('邮箱或密码不正确');
        if (!user) {
            this.verifyPassword(input.password, this.hashPassword('placeholder'));
            this.recordLoginFailure(throttleKey);
            throw invalid;
        }
        if (!this.verifyPassword(input.password, user.passwordHash)) {
            this.recordLoginFailure(throttleKey);
            throw invalid;
        }
        if (!user.isActive)
            throw new common_1.ForbiddenException('该账号已被停用,请联系管理员');
        this.loginFailures.delete(throttleKey);
        const token = (0, crypto_1.randomBytes)(32).toString('base64url');
        const expiresAt = new Date(Date.now() + this.sessionTtlMs);
        await this.sessions.save(this.sessions.create({
            userId: user.id,
            tokenHash: this.hashToken(token),
            expiresAt,
            ip: input.ip?.slice(0, 64) ?? null,
            userAgent: input.userAgent?.slice(0, 255) ?? null,
            lastSeenAt: new Date(),
        }));
        await this.users.update(user.id, { lastLoginAt: new Date() });
        await this.sessions
            .createQueryBuilder()
            .delete()
            .where('user_id = :id', { id: user.id })
            .andWhere('expires_at < :cutoff', { cutoff: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) })
            .execute();
        this.logger.log(`用户登录成功:${email}(role=${user.role})`);
        return { token, expiresAt, user: this.toPublic(user) };
    }
    async resolveSession(token) {
        if (!token)
            return null;
        const session = await this.sessions.findOne({ where: { tokenHash: this.hashToken(token) } });
        if (!session || session.revokedAt)
            return null;
        if (session.expiresAt.getTime() <= Date.now())
            return null;
        const user = await this.users.findOne({ where: { id: session.userId } });
        if (!user || !user.isActive)
            return null;
        const lastSeen = session.lastSeenAt?.getTime() ?? 0;
        if (Date.now() - lastSeen > 60_000) {
            await this.sessions.update(session.id, {
                lastSeenAt: new Date(),
                expiresAt: new Date(Date.now() + this.sessionTtlMs),
            });
        }
        return { id: user.id, email: user.email, role: user.role, displayName: user.displayName };
    }
    async logout(token) {
        if (!token)
            return { revoked: false };
        const res = await this.sessions
            .createQueryBuilder()
            .update()
            .set({ revokedAt: new Date() })
            .where('token_hash = :hash', { hash: this.hashToken(token) })
            .andWhere('revoked_at IS NULL')
            .execute();
        return { revoked: (res.affected ?? 0) > 0 };
    }
    async logoutAll(userId) {
        const res = await this.sessions
            .createQueryBuilder()
            .update()
            .set({ revokedAt: new Date() })
            .where('user_id = :id', { id: userId })
            .andWhere('revoked_at IS NULL')
            .execute();
        return { revoked: res.affected ?? 0 };
    }
    async activeSessions(userId) {
        return this.sessions.find({
            where: { userId },
            order: { id: 'DESC' },
            take: 20,
        });
    }
    async setupRequired() {
        return (await this.users.count()) === 0;
    }
    async setup(input) {
        if (!(await this.setupRequired())) {
            throw new common_1.ConflictException('系统已初始化,请直接登录');
        }
        const user = await this.createUser({
            email: input.email,
            password: input.password,
            role: 'admin',
            displayName: input.display_name || 'Administrator',
        });
        this.logger.log(`首次初始化完成,管理员:${user.email}`);
        return user;
    }
    async createUser(input) {
        const email = (input.email || '').trim().toLowerCase();
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            throw new common_1.BadRequestException('邮箱格式不正确');
        }
        this.assertPasswordStrength(input.password);
        const role = input.role === 'admin' ? 'admin' : 'member';
        if (await this.users.findOne({ where: { email } })) {
            throw new common_1.ConflictException('该邮箱已存在');
        }
        const user = await this.users.save(this.users.create({
            email,
            passwordHash: this.hashPassword(input.password),
            displayName: input.displayName?.trim() || null,
            role,
            isActive: true,
        }));
        return this.toPublic(user);
    }
    async listUsers() {
        const rows = await this.users.find({ order: { id: 'ASC' } });
        return rows.map((u) => this.toPublic(u));
    }
    async findByAccount(account) {
        const key = (account || '').trim().toLowerCase();
        if (!key)
            return null;
        const user = await this.users.findOne({ where: { email: key } });
        return user ? this.toPublic(user) : null;
    }
    async updateUser(id, patch, actor) {
        const user = await this.users.findOne({ where: { id } });
        if (!user)
            throw new common_1.NotFoundException('用户不存在');
        const losingAdmin = (patch.role !== undefined && patch.role !== 'admin' && user.role === 'admin') ||
            (patch.isActive === false && user.role === 'admin');
        if (losingAdmin) {
            const admins = await this.users.count({ where: { role: 'admin', isActive: true } });
            if (admins <= 1)
                throw new common_1.BadRequestException('系统必须保留至少一个启用状态的管理员');
        }
        if (actor.id === id && patch.isActive === false) {
            throw new common_1.BadRequestException('不能停用自己的账号');
        }
        if (patch.password !== undefined)
            this.assertPasswordStrength(patch.password);
        const update = {};
        if (patch.role !== undefined)
            update.role = patch.role === 'admin' ? 'admin' : 'member';
        if (patch.isActive !== undefined)
            update.isActive = patch.isActive;
        if (patch.displayName !== undefined)
            update.displayName = patch.displayName.trim() || null;
        if (patch.password !== undefined)
            update.passwordHash = this.hashPassword(patch.password);
        if (Object.keys(update).length)
            await this.users.update(id, update);
        if (patch.password !== undefined || patch.isActive === false) {
            await this.logoutAll(id);
        }
        return this.toPublic((await this.users.findOne({ where: { id } })));
    }
    assertPasswordStrength(password) {
        if (!password || password.length < MIN_PASSWORD_LENGTH) {
            throw new common_1.BadRequestException(`密码至少 ${MIN_PASSWORD_LENGTH} 位`);
        }
    }
    toPublic(user) {
        return {
            id: user.id,
            email: user.email,
            displayName: user.displayName,
            role: user.role,
            isActive: user.isActive,
            lastLoginAt: user.lastLoginAt,
            createdAt: user.createdAt,
        };
    }
};
exports.AuthService = AuthService;
AuthService.FAIL_WINDOW_MS = 15 * 60 * 1000;
AuthService.FAIL_LIMIT = 10;
exports.AuthService = AuthService = AuthService_1 = __decorate([
    (0, common_1.Injectable)(),
    __param(0, (0, typeorm_1.InjectRepository)(entities_1.User)),
    __param(1, (0, typeorm_1.InjectRepository)(entities_1.Session)),
    __metadata("design:paramtypes", [typeorm_2.Repository,
        typeorm_2.Repository])
], AuthService);
//# sourceMappingURL=auth.service.js.map