"use strict";
var __decorate = (this && this.__decorate) || function (decorators, target, key, desc) {
    var c = arguments.length, r = c < 3 ? target : desc === null ? desc = Object.getOwnPropertyDescriptor(target, key) : desc, d;
    if (typeof Reflect === "object" && typeof Reflect.decorate === "function") r = Reflect.decorate(decorators, target, key, desc);
    else for (var i = decorators.length - 1; i >= 0; i--) if (d = decorators[i]) r = (c < 3 ? d(r) : c > 3 ? d(target, key, r) : d(target, key)) || r;
    return c > 3 && r && Object.defineProperty(target, key, r), r;
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AllExceptionsFilter = exports.ResponseInterceptor = void 0;
exports.traceMiddleware = traceMiddleware;
const common_1 = require("@nestjs/common");
const crypto_1 = require("crypto");
const rxjs_1 = require("rxjs");
function traceMiddleware(req, res, next) {
    const r = req;
    r.traceId = (0, crypto_1.randomUUID)().slice(0, 16);
    r.startTs = Date.now();
    res.setHeader('X-Trace-Id', r.traceId);
    next();
}
let ResponseInterceptor = class ResponseInterceptor {
    intercept(context, next) {
        const req = context.switchToHttp().getRequest();
        const start = req.startTs || Date.now();
        return next.handle().pipe((0, rxjs_1.map)((data) => ({
            status: 'success',
            trace_id: req.traceId || '',
            duration_ms: Date.now() - start,
            data: data ?? null,
            error: null,
        })));
    }
};
exports.ResponseInterceptor = ResponseInterceptor;
exports.ResponseInterceptor = ResponseInterceptor = __decorate([
    (0, common_1.Injectable)()
], ResponseInterceptor);
let AllExceptionsFilter = class AllExceptionsFilter {
    catch(exception, host) {
        const ctx = host.switchToHttp();
        const req = ctx.getRequest();
        const res = ctx.getResponse();
        const status = exception instanceof common_1.HttpException ? exception.getStatus() : 500;
        const message = exception instanceof common_1.HttpException
            ? typeof exception.getResponse() === 'string'
                ? exception.getResponse()
                : exception.getResponse()?.message || exception.message
            : '服务内部错误';
        res.status(status).json({
            status: 'error',
            trace_id: req.traceId || '',
            duration_ms: Date.now() - (req.startTs || Date.now()),
            data: null,
            error: { code: status === 500 ? 'internal_error' : 'api_error', message: message },
        });
    }
};
exports.AllExceptionsFilter = AllExceptionsFilter;
exports.AllExceptionsFilter = AllExceptionsFilter = __decorate([
    (0, common_1.Catch)(),
    (0, common_1.Injectable)()
], AllExceptionsFilter);
//# sourceMappingURL=http.js.map