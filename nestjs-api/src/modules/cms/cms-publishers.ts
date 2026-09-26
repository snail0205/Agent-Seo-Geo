/**
 * 可插拔发布器。
 *
 * 为什么要抽象:PRD v2.0 只写了「CMS 发布」,但用户可能用 WordPress、Ghost、Hugo/Jekyll、
 * 也可能只是想让 n8n/Zapier 接一下。把发布动作收敛成一个小接口,新增目标只加一个实现,
 * 不用碰发布流程与审计逻辑。
 */

export interface CmsSiteConfig {
  id: number
  kind: string
  baseUrl: string | null
  username: string | null
  /** 已解密的密钥(应用密码 / 令牌) */
  secret: string | null
  defaultStatus: string
  /** 该站点的 AI 披露策略: none | meta | jsonld | visible(PRD 11 合规) */
  aiDisclosure: string
}

export interface PublishInput {
  articleId: number
  title: string
  html: string
  slug: string
  status: 'draft' | 'publish'
  excerpt?: string | null
  /** AI 合规元数据:正文里的标记由 cms.service 注入,这里只是给接收端的结构化副本 */
  ai?: {
    generated: boolean
    disclosure: string
    confidence: number | null
    lowConfidence: boolean
  } | null
}

export interface PublishOutcome {
  remoteId: string | null
  remoteUrl: string | null
  detail?: unknown
}

export interface TestOutcome {
  ok: boolean
  message: string
  detail?: unknown
}

export interface Publisher {
  publish(site: CmsSiteConfig, input: PublishInput): Promise<PublishOutcome>
  test(site: CmsSiteConfig): Promise<TestOutcome>
}

const TIMEOUT_MS = 15000

function trimBase(url: string | null): string {
  return (url || '').trim().replace(/\/+$/, '')
}

function basicAuth(user: string, pass: string): string {
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`
}

function errText(e: unknown): string {
  if (e instanceof Error) {
    // fetch 超时/连接失败的错误信息比较简陋,补一句可读的
    if (e.name === 'TimeoutError') return `请求超时(>${TIMEOUT_MS}ms)`
    return e.message
  }
  return String(e)
}

/** WordPress REST API(需在用户资料里生成「应用密码」) */
export const wordpressPublisher: Publisher = {
  async publish(site, input) {
    const base = trimBase(site.baseUrl)
    if (!base) throw new Error('WordPress 站点缺少 base_url')
    if (!site.username || !site.secret) throw new Error('WordPress 站点缺少用户名或应用密码')
    const res = await fetch(`${base}/wp-json/wp/v2/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: basicAuth(site.username, site.secret),
      },
      body: JSON.stringify({
        title: input.title,
        content: input.html,
        status: input.status,
        slug: input.slug,
        excerpt: input.excerpt ?? undefined,
        // AI 披露只用「正文内标记」表达:WordPress 的 posts 端点对未知字段的处理
        // 随版本/插件而变,多塞字段有被 400 拒掉的风险,而 meta 标记本身随内容入正文。
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`WordPress 返回 ${res.status}:${text.slice(0, 300)}`)
    const data = JSON.parse(text) as { id?: number; link?: string; status?: string }
    return {
      remoteId: data.id != null ? String(data.id) : null,
      remoteUrl: data.link ?? null,
      detail: { id: data.id, status: data.status, link: data.link },
    }
  },
  async test(site) {
    const base = trimBase(site.baseUrl)
    if (!base) return { ok: false, message: '缺少 base_url' }
    if (!site.username || !site.secret) return { ok: false, message: '缺少用户名或应用密码' }
    try {
      const res = await fetch(`${base}/wp-json/wp/v2/users/me?context=edit`, {
        headers: { Authorization: basicAuth(site.username, site.secret) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (res.ok) {
        const me = (await res.json()) as { name?: string; slug?: string; id?: number }
        return { ok: true, message: `认证通过:${me.name ?? me.slug ?? 'unknown'}`, detail: { id: me.id } }
      }
      if (res.status === 401 || res.status === 403) {
        return {
          ok: false,
          message: '认证失败(401/403):检查用户名与「应用密码」,并确认站点允许 REST API',
        }
      }
      return { ok: false, message: `站点返回 ${res.status}:${(await res.text()).slice(0, 200)}` }
    } catch (e) {
      return { ok: false, message: `无法连接:${errText(e)}` }
    }
  },
}

/** 通用 webhook:POST JSON 到任意接收端(n8n / Zapier / 自建构建钩子) */
export const webhookPublisher: Publisher = {
  async publish(site, input) {
    const url = trimBase(site.baseUrl)
    if (!url) throw new Error('Webhook 站点缺少接收地址')
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (site.secret) headers.Authorization = `Bearer ${site.secret}`
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        event: 'article.publish',
        article_id: input.articleId,
        title: input.title,
        slug: input.slug,
        status: input.status,
        excerpt: input.excerpt ?? null,
        html: input.html,
        // 机器可读的合规副本:接收端(n8n / 自建构建钩子)常把 html 直接落库,
        // 给它一份结构化字段,免得再去正则解析 HTML 里的 meta
        ai: input.ai ?? null,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(`Webhook 返回 ${res.status}:${text.slice(0, 300)}`)
    let data: Record<string, unknown> | null = null
    try {
      data = text ? (JSON.parse(text) as Record<string, unknown>) : null
    } catch {
      // 接收端可能不回 JSON,这不影响发布成功
    }
    return {
      remoteId: data?.id != null ? String(data.id) : null,
      remoteUrl: (data?.url as string) ?? (data?.link as string) ?? null,
      detail: { status: res.status, body: text.slice(0, 200) },
    }
  },
  async test(site) {
    const url = trimBase(site.baseUrl)
    if (!url) return { ok: false, message: '缺少接收地址' }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (site.secret) headers.Authorization = `Bearer ${site.secret}`
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ event: 'ping', at: new Date().toISOString() }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (res.ok) return { ok: true, message: `接收端已响应(${res.status})`, detail: { status: res.status } }
      if (res.status === 401 || res.status === 403) return { ok: false, message: '鉴权失败:检查令牌是否正确' }
      return { ok: false, message: `接收端返回 ${res.status}:${(await res.text()).slice(0, 200)}` }
    } catch (e) {
      return { ok: false, message: `无法连接:${errText(e)}` }
    }
  },
}

/** 站内发布:复用 NestJS 渲染的 /blog/:id 公开页(原行为,作为默认与兜底) */
export const internalPublisher: Publisher = {
  async publish(_site, input) {
    const base = trimBase(process.env.PUBLIC_BASE_URL || 'http://localhost:3000')
    return { remoteId: String(input.articleId), remoteUrl: `${base}/blog/${input.articleId}`, detail: { kind: 'internal' } }
  },
  async test() {
    return { ok: true, message: '站内发布无需连接测试(由本服务渲染 /blog/:id)' }
  },
}

export const PUBLISHER_KINDS = ['internal', 'wordpress', 'webhook'] as const
export type PublisherKind = (typeof PUBLISHER_KINDS)[number]

export function publisherFor(kind: string): Publisher {
  switch (kind) {
    case 'wordpress':
      return wordpressPublisher
    case 'webhook':
      return webhookPublisher
    case 'internal':
      return internalPublisher
    default:
      throw new Error(`不支持的发布目标类型:${kind}`)
  }
}
