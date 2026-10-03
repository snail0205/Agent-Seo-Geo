  import { ValidationPipe } from '@nestjs/common'
  import { NestFactory } from '@nestjs/core'
  import { DataSource } from 'typeorm'
  import { AppModule } from './app.module'
  import { Article } from './entities'
  import { traceMiddleware } from './common/http'
  import { injectAiDisclosure, normalizeAiDisclosure } from './common/ai-disclosure'
  import { publicPageSecurityHeaders, sanitizeArticleHtml } from './common/html-sanitize'

  function escapeHtml(s: string) {
    return s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
  }

  function renderArticlePage(a: Article): string {
    const title = a.title?.trim() || 'SeoGeo 文章'
    const desc = (a.outlineJson as { meta_description?: string } | null)?.meta_description?.trim() || ''
    // 正文必须消毒后才拼进页面:这是与后台同源的公开页,正文里的 <script>
    // 可以带着访客的会话去调 /api(见 common/html-sanitize.ts 的说明)
    const content = sanitizeArticleHtml(a.contentHtml) || '<p>（文章内容为空）</p>'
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
    ].join('\n')

    // 站内公开页同样是「对外发布」面:AI 生成的正文必须带披露标记(PRD 11 合规)。
    // 在渲染时注入而不是改写库里的 content_html —— 库里存的始终是正文本身,
    // 披露策略变化后老文章重新渲染即可生效,也不会把标记写进人工编辑的正文。
    if (!a.aiGenerated) return page
    return injectAiDisclosure(page, normalizeAiDisclosure(a.aiDisclosure, 'meta'), {
      generatedAt: a.createdAt,
      confidence: a.confidence,
      lowConfidence: a.confidence != null && Number(a.confidence) <= 60,
    }).html
  }

  async function bootstrap() {
    const app = await NestFactory.create(AppModule)
    app.setGlobalPrefix('api')
    app.enableCors({ origin: true })
    app.use(traceMiddleware)

    // 站内发布：公开文章页（不走 /api 前缀、无需鉴权、不被响应包装）
    const ds = app.get(DataSource)
    app.use('/blog/:id', async (req, res) => {
      if (req.method !== 'GET') return
      const id = Number((req.params as any).id)
      const article = await ds.getRepository(Article).findOne({ where: { id } })
      // 门槛是「已发布」而不是「有正文」:正文在生成时就以 draft 落库,只看 contentHtml
      // 等于把未审核、未发布、且可能属于别人项目的正文暴露给匿名访客(顺序枚举 id 即可)。
      // 发布动作会把 status 置为 published(cms.service.ts / articles 发布路径),所以
      // 走完正常发布流程的文章不受影响。
      if (!article || !article.contentHtml || article.status !== 'published') {
        res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8')
        res.send('<h1>404 Not Found</h1>')
        return
      }
      // 同源公开页的加固头:CSP 不含任何脚本源 → 即使消毒器漏了变形也无法执行
      for (const [k, v] of Object.entries(publicPageSecurityHeaders())) res.setHeader(k, v)
      res.setHeader('Content-Type', 'text/html; charset=utf-8')
      res.send(renderArticlePage(article))
    })

    // 健康检查:容器编排/负载均衡需要探活。此前只有 AI 服务有 /healthz,
    // NestJS 侧完全没有,导致 compose/K8s 只能用 service_started 这种"启动了就算好"的判断。
    app.use('/healthz', async (_req, res) => {
      let db = 'ok'
      try {
        await ds.query('SELECT 1')
      } catch (e) {
        db = e instanceof Error ? e.message : String(e)
      }
      const ok = db === 'ok'
      res.status(ok ? 200 : 503).json({
        status: ok ? 'ok' : 'error',
        db,
        uptime_s: Math.round(process.uptime()),
      })
    })

    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))
    const port = Number(process.env.PORT || 3000)
    await app.listen(port)
    console.log(`SeoGeo NestJS API: http://localhost:${port}/api`)
    console.log(`站内发布示例: http://localhost:${port}/blog/1`)
  }
  void bootstrap()