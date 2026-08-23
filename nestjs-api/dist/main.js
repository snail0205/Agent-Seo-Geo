"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const app_module_1 = require("./app.module");
const http_1 = require("./common/http");
async function bootstrap() {
    const app = await core_1.NestFactory.create(app_module_1.AppModule);
    app.setGlobalPrefix('api');
    app.enableCors({ origin: true });
    app.use(http_1.traceMiddleware);
    app.useGlobalPipes(new common_1.ValidationPipe({ whitelist: true, transform: true }));
    const port = Number(process.env.PORT || 3000);
    await app.listen(port);
    console.log(`SeoGeo NestJS API: http://localhost:${port}/api`);
}
void bootstrap();
//# sourceMappingURL=main.js.map