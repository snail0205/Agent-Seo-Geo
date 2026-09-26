"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const core_1 = require("@nestjs/core");
const typeorm_1 = require("typeorm");
const app_module_1 = require("./app.module");
const entities_1 = require("./entities");
const http_1 = require("./common/http");
const ai_disclosure_1 = require("./common/ai-disclosure");
function escapeHtml(s) {
    return s
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
function renderArticlePage(a) {
    const title = a.title?.trim() || 'SeoGeo 文章';
    const desc = a.outlineJson?.meta_description?.trim() || '';
    const content = a.contentHtml || '<p>（文章内容为空）</p>';
    const page = [
        '<!DOCTYPE html>',
        '<html lang="zh-CN">',
        '<head>',
        '<meta charset="utf-8">',
        '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${escapeHtml(title)}</title>`,
        desc ? `<meta name="description" content="${escapeHtml(desc)}">` : '',
        '<style>body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;max-width:760px;margin:48px auto;padding:0 20px;line-height:1.7;color:#1a202c}h1{font-size:1.8rem;line-height:1.3}h2{margin-top:1.6em;font-size:1.3rem}img{max-width:100%;height:auto}</style>',
        '</head>',
        '<body>',
        `<article>${content}</article>`,
        '</body>',
        '</html>',
    ].join('\n');
    if (!a.aiGenerated)
        return page;
    return (0, ai_disclosure_1.injectAiDisclosure)(page, (0, ai_disclosure_1.normalizeAiDisclosure)(a.aiDisclosure, 'meta'), {
        generatedAt: a.createdAt,
        confidence: a.confidence,
        lowConfidence: a.confidence != null && Number(a.confidence) <= 60,
    }).html;
}
async function bootstrap() {
    const app = await core_1.NestFactory.create(app_module_1.AppModule);
    app.setGlobalPrefix('api');
    app.enableCors({ origin: true });
    app.use(http_1.traceMiddleware);
    const ds = app.get(typeorm_1.DataSource);
    app.use('/blog/:id', async (req, res) => {
        if (req.method !== 'GET')
            return;
        const id = Number(req.params.id);
        const article = await ds.getRepository(entities_1.Article).findOne({ where: { id } });
        if (!article || !article.contentHtml) {
            res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8');
            res.send('<h1>404 Not Found</h1>');
            return;
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(renderArticlePage(article));
    });
    app.useGlobalPipes(new common_1.ValidationPipe({ whitelist: true, transform: true }));
    const port = Number(process.env.PORT || 3000);
    await app.listen(port);
    console.log(`SeoGeo NestJS API: http://localhost:${port}/api`);
    console.log(`站内发布示例: http://localhost:${port}/blog/1`);
}
void bootstrap();
//# sourceMappingURL=main.js.map