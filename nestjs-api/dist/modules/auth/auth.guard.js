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
var AuthGuard_1;
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthGuard = void 0;
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const auth_decorators_1 = require("../../common/auth.decorators");
const auth_service_1 = require("./auth.service");
function parseCookie(header, name) {
    if (!header)
        return null;
    for (const part of header.split(';')) {
        const idx = part.indexOf('=');
        if (idx < 0)
            continue;
        if (part.slice(0, idx).trim() === name)
            return decodeURIComponent(part.slice(idx + 1).trim());
    }
    return null;
}
let AuthGuard = AuthGuard_1 = class AuthGuard {
    constructor(reflector, auth) {
        this.reflector = reflector;
        this.auth = auth;
        this.logger = new common_1.Logger(AuthGuard_1.name);
    }
    async canActivate(context) {
        const target = [context.getHandler(), context.getClass()];
        if (this.reflector.getAllAndOverride(auth_decorators_1.IS_PUBLIC_KEY, target))
            return true;
        const req = context.switchToHttp().getRequest();
        const user = await this.authenticate(req);
        if (!user)
            throw new common_1.UnauthorizedException('未登录或会话已过期');
        req.user = user;
        const required = this.reflector.getAllAndOverride(auth_decorators_1.ROLES_KEY, target);
        if (required?.length && !required.includes(user.role)) {
            throw new common_1.ForbiddenException(`需要 ${required.join(' / ')} 权限`);
        }
        return true;
    }
    async authenticate(req) {
        if (process.env.AUTH_DEV_BYPASS === 'true') {
            const expected = process.env.DEV_AUTH_TOKEN || 'dev-frontend-token';
            const headerToken = req.headers['x-dev-token'];
            if (typeof headerToken === 'string' && headerToken === expected) {
                return {
                    id: 0,
                    email: 'dev-bypass@local',
                    role: 'admin',
                    displayName: '开发模式(绕过登录)',
                    devBypass: true,
                };
            }
        }
        const token = this.readToken(req);
        if (!token)
            return null;
        const user = await this.auth.resolveSession(token);
        if (user)
            req.sessionToken = token;
        return user;
    }
    readToken(req) {
        const auth = req.headers['authorization'];
        if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
            return auth.slice(7).trim() || null;
        }
        return parseCookie(req.headers['cookie'], (0, auth_service_1.sessionCookieName)());
    }
};
exports.AuthGuard = AuthGuard;
exports.AuthGuard = AuthGuard = AuthGuard_1 = __decorate([
    (0, common_1.Injectable)(),
    __metadata("design:paramtypes", [core_1.Reflector,
        auth_service_1.AuthService])
], AuthGuard);
//# sourceMappingURL=auth.guard.js.map