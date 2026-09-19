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
var _a, _b, _c, _d, _e;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthController = void 0;
const common_1 = require("@nestjs/common");
const class_validator_1 = require("class-validator");
const auth_decorators_1 = require("../../common/auth.decorators");
const auth_service_1 = require("./auth.service");
class LoginDto {
}
__decorate([
    (0, class_validator_1.IsEmail)({}, { message: '邮箱格式不正确' }),
    __metadata("design:type", String)
], LoginDto.prototype, "email", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(1, { message: '请输入密码' }),
    __metadata("design:type", String)
], LoginDto.prototype, "password", void 0);
class SetupDto {
}
__decorate([
    (0, class_validator_1.IsEmail)({}, { message: '邮箱格式不正确' }),
    __metadata("design:type", String)
], SetupDto.prototype, "email", void 0);
__decorate([
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(8, { message: '密码至少 8 位' }),
    (0, class_validator_1.MaxLength)(128),
    __metadata("design:type", String)
], SetupDto.prototype, "password", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(128),
    __metadata("design:type", String)
], SetupDto.prototype, "display_name", void 0);
class CreateUserDto extends SetupDto {
}
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], CreateUserDto.prototype, "role", void 0);
class UpdateUserDto {
}
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    __metadata("design:type", String)
], UpdateUserDto.prototype, "role", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsBoolean)(),
    __metadata("design:type", Boolean)
], UpdateUserDto.prototype, "isActive", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MaxLength)(128),
    __metadata("design:type", String)
], UpdateUserDto.prototype, "displayName", void 0);
__decorate([
    (0, class_validator_1.IsOptional)(),
    (0, class_validator_1.IsString)(),
    (0, class_validator_1.MinLength)(8, { message: '密码至少 8 位' }),
    (0, class_validator_1.MaxLength)(128),
    __metadata("design:type", String)
], UpdateUserDto.prototype, "password", void 0);
let AuthController = class AuthController {
    constructor(auth) {
        this.auth = auth;
    }
    async status() {
        return {
            setupRequired: await this.auth.setupRequired(),
            devBypass: process.env.AUTH_DEV_BYPASS === 'true',
        };
    }
    async setup(dto, req, res) {
        const user = await this.auth.setup(dto);
        const session = await this.auth.login({
            email: dto.email,
            password: dto.password,
            ip: req.ip,
            userAgent: req.headers['user-agent'],
        });
        this.setCookie(res, session.token, session.expiresAt);
        return { user, expiresAt: session.expiresAt };
    }
    async login(dto, req, res) {
        const session = await this.auth.login({
            email: dto.email,
            password: dto.password,
            ip: req.ip,
            userAgent: req.headers['user-agent'],
        });
        this.setCookie(res, session.token, session.expiresAt);
        return { user: session.user, expiresAt: session.expiresAt };
    }
    async logout(req, res) {
        const result = await this.auth.logout(req.sessionToken ?? null);
        res.clearCookie((0, auth_service_1.sessionCookieName)(), { path: '/' });
        return { ...result, devBypass: !!req.user?.devBypass };
    }
    async logoutAll(req) {
        if (req.user?.devBypass || !req.user)
            return { revoked: 0, devBypass: true };
        return this.auth.logoutAll(req.user.id);
    }
    me(req) {
        return {
            user: req.user ?? null,
            authenticated: !!req.user && !req.user.devBypass,
            devBypass: !!req.user?.devBypass,
        };
    }
    sessions(req) {
        if (req.user?.devBypass || !req.user)
            return [];
        return this.auth.activeSessions(req.user.id);
    }
    listUsers() {
        return this.auth.listUsers();
    }
    createUser(dto) {
        return this.auth.createUser({
            email: dto.email,
            password: dto.password,
            role: dto.role,
            displayName: dto.display_name,
        });
    }
    updateUser(id, dto, req) {
        return this.auth.updateUser(id, dto, req.user);
    }
    setCookie(res, token, expires) {
        res.cookie((0, auth_service_1.sessionCookieName)(), token, {
            httpOnly: true,
            sameSite: 'lax',
            secure: process.env.NODE_ENV === 'production',
            path: '/',
            expires,
        });
    }
};
exports.AuthController = AuthController;
__decorate([
    (0, auth_decorators_1.Public)(),
    (0, common_1.Get)('status'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "status", null);
__decorate([
    (0, auth_decorators_1.Public)(),
    (0, common_1.Post)('setup'),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __param(2, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [SetupDto, Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "setup", null);
__decorate([
    (0, auth_decorators_1.Public)(),
    (0, common_1.Post)('login'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Body)()),
    __param(1, (0, common_1.Req)()),
    __param(2, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [LoginDto, Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "login", null);
__decorate([
    (0, common_1.Post)('logout'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Req)()),
    __param(1, (0, common_1.Res)({ passthrough: true })),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [typeof (_a = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _a : Object, Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "logout", null);
__decorate([
    (0, common_1.Post)('logout-all'),
    (0, common_1.HttpCode)(200),
    __param(0, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [typeof (_b = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _b : Object]),
    __metadata("design:returntype", Promise)
], AuthController.prototype, "logoutAll", null);
__decorate([
    (0, common_1.Get)('me'),
    __param(0, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [typeof (_c = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _c : Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "me", null);
__decorate([
    (0, common_1.Get)('sessions'),
    __param(0, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [typeof (_d = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _d : Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "sessions", null);
__decorate([
    (0, auth_decorators_1.Roles)('admin'),
    (0, common_1.Get)('users'),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", []),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "listUsers", null);
__decorate([
    (0, auth_decorators_1.Roles)('admin'),
    (0, common_1.Post)('users'),
    __param(0, (0, common_1.Body)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [CreateUserDto]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "createUser", null);
__decorate([
    (0, auth_decorators_1.Roles)('admin'),
    (0, common_1.Patch)('users/:id'),
    __param(0, (0, common_1.Param)('id', common_1.ParseIntPipe)),
    __param(1, (0, common_1.Body)()),
    __param(2, (0, common_1.Req)()),
    __metadata("design:type", Function),
    __metadata("design:paramtypes", [Number, UpdateUserDto, typeof (_e = typeof AuthedRequest !== "undefined" && AuthedRequest) === "function" ? _e : Object]),
    __metadata("design:returntype", void 0)
], AuthController.prototype, "updateUser", null);
exports.AuthController = AuthController = __decorate([
    (0, common_1.Controller)('auth'),
    __metadata("design:paramtypes", [auth_service_1.AuthService])
], AuthController);
//# sourceMappingURL=auth.controller.js.map