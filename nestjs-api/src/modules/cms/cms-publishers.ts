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
  /**
   * 分类/标签。填**名称**(也接受纯数字的 term id 字符串):
   * 让用户去后台查 WordPress 的内部 id 是不现实的,而分类名是它本来就认识的。
   */
  terms?: { categories?: string[]; tags?: string[] } | null
  /** 特色图在远端媒体库里的 id(由 cms.service 先上传媒体再传进来) */
  featuredMediaId?: number | null
  /** AI 合规元数据:正文里的标记由 cms.service 注入,这里只是给接收端的结构化副本 */
  ai?: {
    generated: boolean
    disclosure: string
    confidence: number | null
    lowConfidence: boolean
  } | null
}

/** 要上传到远端媒体库的一张图片(字节已在内存里,来源校验由调用方负责) */
export interface MediaUploadInput {
  filename: string
  contentType: string
  /**
   * 显式写成 `Uint8Array<ArrayBuffer>` 而不是裸 `Uint8Array`:后者在 TS 里是
   * `ArrayBufferLike`(可能是 SharedArrayBuffer),不能直接当 fetch 的 body,
   * 也不接受 SharedArrayBuffer 之外的视图 —— 与其在调用处强转,不如在这里说清楚。
   */
  bytes: Uint8Array<ArrayBuffer>
  title?: string | null
  altText?: string | null
}

export interface MediaOutcome {
  remoteId: string | null
  remoteUrl: string | null
  detail?: unknown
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
  /**
   * 把图片上传到远端媒体库。**可选**:webhook/站内发布没有媒体库这个概念,
   * 有实现才允许,调用方按 `uploadMedia` 是否存在决定能不能用(见 cms.service)。
   */
  uploadMedia?(site: CmsSiteConfig, input: MediaUploadInput): Promise<MediaOutcome>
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

/**
 * WordPress REST 入口探测。
 *
 * 真实站点实测(2026-09-27,wordpress:6.6 官方镜像默认安装)发现两个坑:
 * 1) 默认是**朴素固定链接**,`/wp-json/wp/v2/posts` 这条路走不通,只有
 *    `/?rest_route=/wp/v2/posts` 可用;
 * 2) 只看状态码会被骗 —— 该配置下 `/wp-json/` 返回 **200 + text/html**(WordPress 拿
 *    自己的 404 页面回的),于是"探测成功"却拿到一堆 HTML,后续 JSON.parse 抛一个
 *    莫名其妙的 `Unexpected token '<'`。
 *
 * 所以判定标准是内容而不是状态码:必须真的是 REST 索引(JSON 且含 namespaces/routes)。
 * 另外注意 query 拼接:朴素模式下 rest_route 本身就在 query 里,追加参数必须用 `&`,
 * 用 `?` 会把路由拼成 `rest_route=/wp/v2/users/me?context=edit` → 404 rest_no_route。
 */
async function wordpressRestBase(base: string): Promise<{
  pretty: boolean
  restUrl: (route: string, params?: Record<string, string>) => string
}> {
  const build = (pretty: boolean) => (route: string, params?: Record<string, string>) => {
    const query = params ? Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&') : ''
    return pretty
      ? `${base}/wp-json${route}${query ? `?${query}` : ''}`
      : `${base}/?rest_route=${route}${query ? `&${query}` : ''}`
  }
  try {
    const res = await fetch(`${base}/wp-json/`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    const contentType = res.headers.get('content-type') ?? ''
    if (res.status >= 200 && res.status < 300 && contentType.includes('application/json')) {
      const body = await res.text()
      if (body.includes('"namespaces"') || body.includes('"routes"')) {
        return { pretty: true, restUrl: build(true) }
      }
    }
  } catch {
    // 探测失败不吞网络问题:让真正的请求去报错
  }
  return { pretty: false, restUrl: build(false) }
}

/** 把 WordPress 的 401/403 翻译成可操作的提示。
 *
 * 实测踩到的坑:站点是 HTTP(非 SSL)且环境类型为 production 时,WordPress 会
 * **禁用应用密码**(`wp_is_application_passwords_available()` 为 false),于是
 * Basic Auth 必然 401 —— 用户会以为是密码填错了,实际上这条路根本不通。
 */
function wordpressAuthHint(base: string, status: number, body: string): string {
  const baseMsg = `WordPress 返回 ${status}:${body.slice(0, 200)}`
  if (status !== 401 && status !== 403) return baseMsg
  if (base.startsWith('http://')) {
    return (
      `${baseMsg} 提示:该站点是 HTTP(非 HTTPS),WordPress 在非 SSL 且环境类型为 production 时` +
      '会禁用应用密码,Basic Auth 必然 401。请给站点启用 HTTPS;开发站点可设 WP_ENVIRONMENT_TYPE=local。'
    )
  }
  return `${baseMsg} 提示:确认用户名与「应用密码」正确(不是登录密码),且该应用密码未被撤销。`
}

type WpRest = { pretty: boolean; restUrl: (route: string, params?: Record<string, string>) => string }

/** WordPress REST 调用:统一带鉴权、解析 JSON、把非 2xx 翻译成人能看懂的话 */
async function wpCall<T = Record<string, unknown>>(
  rest: WpRest,
  site: { username: string | null; secret: string | null; baseUrl: string | null },
  route: string,
  init: { method?: string; body?: unknown; raw?: BodyInit; headers?: Record<string, string> } = {},
): Promise<{ status: number; data: T | null; text: string }> {
  const headers: Record<string, string> = {
    Authorization: basicAuth(site.username ?? '', site.secret ?? ''),
    ...(init.headers ?? {}),
  }
  let body: BodyInit | undefined
  if (init.raw !== undefined) {
    body = init.raw
  } else if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(init.body)
  }
  const res = await fetch(rest.restUrl(route), {
    method: init.method ?? 'GET',
    headers,
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const text = await res.text()
  let data: T | null = null
  try {
    data = text ? (JSON.parse(text) as T) : null
  } catch {
    /* 非 JSON(多数是 WP 的 HTML 错误页):由调用方按 text 处理 */
  }
  return { status: res.status, data, text }
}

/** 把分类/标签名变成 URL 里能用的 slug(与 WP 自己的 sanitize_title 大致对齐) */
function termSlug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .slice(0, 200)
}

const WP_TAXONOMY_LIMIT = 100

/**
 * 解析分类/标签:**先按 slug 查,查不到再创建**。
 *
 * 为什么不直接 POST 创建:WordPress 对已存在的 term 会返回 400 `term_exists`,
 * 但那是个错误响应 —— 把它当失败处理的话,"给文章打一个已存在的分类"这种最
 * 正常的操作反而做不成。所以先查后建,并把 `term_exists` 当**成功**兜底
 * (并发创建时两边同时查不到,由 WP 去重,这时靠错响应里的 term_id 拿到结果)。
 */
async function resolveTerms(
  rest: WpRest,
  site: { username: string | null; secret: string | null; baseUrl: string | null },
  taxonomy: 'categories' | 'tags',
  values: string[],
): Promise<{ ids: number[]; items: Array<{ input: string; id: number; name: string; created: boolean }> }> {
  const ids: number[] = []
  const items: Array<{ input: string; id: number; name: string; created: boolean }> = []
  for (const raw of values.slice(0, WP_TAXONOMY_LIMIT)) {
    const value = raw.trim()
    if (!value) continue
    // 纯数字 = 直接给 id(允许高级用户精确指定)
    if (/^\d+$/.test(value)) {
      const id = Number(value)
      ids.push(id)
      items.push({ input: value, id, name: value, created: false })
      continue
    }

    const slug = termSlug(value)
    if (slug) {
      const found = await wpFetchJson<Array<{ id: number; name: string }>>(rest, site, `/wp/v2/${taxonomy}`, {
        params: { slug, per_page: '1' },
      })
      if (Array.isArray(found) && found.length > 0 && found[0]?.id != null) {
        ids.push(found[0].id)
        items.push({ input: value, id: found[0].id, name: found[0].name ?? value, created: false })
        continue
      }
    }

    const created = await wpCall<{ id?: number; name?: string; code?: string; data?: { term_id?: number } }>(
      rest,
      site,
      `/wp/v2/${taxonomy}`,
      { method: 'POST', body: { name: value, slug: slug || undefined } },
    )
    if (created.data?.id != null) {
      ids.push(created.data.id)
      items.push({ input: value, id: created.data.id, name: created.data.name ?? value, created: true })
      continue
    }
    // 并发下会被 WP 判为 term_exists:错响应里带着已存在 term 的 id
    const existingId = created.data?.data?.term_id
    if (created.data?.code === 'term_exists' && existingId != null) {
      ids.push(existingId)
      items.push({ input: value, id: existingId, name: value, created: false })
      continue
    }
    throw new Error(
      `创建${taxonomy === 'categories' ? '分类' : '标签'}「${value}」失败:WordPress 返回 ${created.status}:${created.text.slice(0, 200)}`,
    )
  }
  return { ids, items }
}

/** 带 query 参数的 GET(restUrl 已经处理了朴素固定链接下必须用 & 的坑) */
async function wpFetchJson<T>(
  rest: WpRest,
  site: { username: string | null; secret: string | null; baseUrl: string | null },
  route: string,
  opts: { params?: Record<string, string>; method?: string; body?: unknown },
): Promise<T | null> {
  const url = rest.restUrl(route, opts.params)
  const headers: Record<string, string> = { Authorization: basicAuth(site.username ?? '', site.secret ?? '') }
  let body: string | undefined
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  const res = await fetch(url, {
    method: opts.method ?? 'GET',
    headers,
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const text = await res.text()
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new Error(wordpressAuthHint(String(site.baseUrl ?? ''), res.status, text))
    throw new Error(`WordPress ${opts.method ?? 'GET'} ${route} 返回 ${res.status}:${text.slice(0, 200)}`)
  }
  try {
    return text ? (JSON.parse(text) as T) : null
  } catch {
    throw new Error(`WordPress ${route} 返回的不是 JSON(可能是固定链接或安全插件改写):${text.slice(0, 120)}`)
  }
}

/** WordPress REST API(需在用户资料里生成「应用密码」;站点须为 HTTPS) */
export const wordpressPublisher: Publisher = {
  async publish(site, input) {
    const base = trimBase(site.baseUrl)
    if (!base) throw new Error('WordPress 站点缺少 base_url')
    if (!site.username || !site.secret) throw new Error('WordPress 站点缺少用户名或应用密码')
    const rest = await wordpressRestBase(base)

    // 分类/标签:先解析成 term id 再发文章。失败要**在发文之前**失败 ——
    // 否则会留下一批"发出去了但没挂分类"的文章,比直接报错更难收拾。
    const categories = await resolveTerms(rest, site, 'categories', input.terms?.categories ?? [])
    const tags = await resolveTerms(rest, site, 'tags', input.terms?.tags ?? [])

    const res = await fetch(rest.restUrl('/wp/v2/posts'), {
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
        // 空数组不传(免得把已有的分类清空);有值才带上
        ...(categories.ids.length > 0 ? { categories: categories.ids } : {}),
        ...(tags.ids.length > 0 ? { tags: tags.ids } : {}),
        ...(input.featuredMediaId != null ? { featured_media: input.featuredMediaId } : {}),
        // AI 披露只用「正文内标记」表达:WordPress 的 posts 端点对未知字段的处理
        // 随版本/插件而变,多塞字段有被 400 拒掉的风险,而 meta 标记本身随内容入正文。
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(wordpressAuthHint(base, res.status, text))
    const data = JSON.parse(text) as {
      id?: number
      link?: string
      status?: string
      categories?: number[]
      tags?: number[]
      featured_media?: number
    }
    return {
      remoteId: data.id != null ? String(data.id) : null,
      remoteUrl: data.link ?? null,
      detail: {
        id: data.id,
        status: data.status,
        link: data.link,
        rest_route: rest.pretty ? 'pretty' : 'plain',
        // 回读 WordPress 实际挂上的 term:我们发的是 id,以对方的回执为准
        categories: data.categories ?? categories.ids,
        tags: data.tags ?? tags.ids,
        termItems: [...categories.items, ...tags.items],
        createdTerms: [...categories.items, ...tags.items].filter((t) => t.created).map((t) => t.name),
        featuredMedia: data.featured_media ?? input.featuredMediaId ?? null,
      },
    }
  },
  /**
   * 上传图片到 WordPress 媒体库。
   *
   * 两个真实站点的坑:
   * 1) 二进制的 Content-Type 必须由我们给出(WP 靠它决定附件类型),同时
   *    `Content-Disposition` 里的 filename 决定文件名与扩展名 —— 少一个就会被
   *    拒成 `rest_upload_no_content_disposition`;
   * 2) 上传接口**不做** wp_kses 那套过滤,所以类型白名单必须由我们这侧卡死
   *    (见 cms.service 的 magic bytes 校验):SVG 能带脚本,传上去就是存储型 XSS。
   */
  async uploadMedia(site, input) {
    const base = trimBase(site.baseUrl)
    if (!base) throw new Error('WordPress 站点缺少 base_url')
    if (!site.username || !site.secret) throw new Error('WordPress 站点缺少用户名或应用密码')
    const rest = await wordpressRestBase(base)

    const res = await fetch(rest.restUrl('/wp/v2/media'), {
      method: 'POST',
      headers: {
        Authorization: basicAuth(site.username, site.secret),
        'Content-Type': input.contentType,
        // filename 必须在这里:WP 用它当附件文件名,也用来校验扩展名
        'Content-Disposition': `attachment; filename="${input.filename}"`,
      },
      // Blob 而不是裸字节数组:BodyInit 不收裸 Uint8Array,Blob 同时把类型带给 undici
      body: new Blob([input.bytes], { type: input.contentType }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const text = await res.text()
    if (!res.ok) throw new Error(wordpressAuthHint(base, res.status, text))
    const data = JSON.parse(text) as {
      id?: number
      source_url?: string
      media_type?: string
      mime_type?: string
      alt_text?: string
    }
    if (data.id == null) throw new Error(`WordPress 上传成功但没返回附件 id:${text.slice(0, 160)}`)

    // alt 文本单独补一次:上传接口不认 alt_text 字段(会被忽略),
    // 而图片缺 alt 正是 PRD 站内审计里要被扣分的项,导入时不补等于把问题带进来。
    let altApplied: string | null = null
    if (input.altText) {
      const patch = await wpCall(rest, site, `/wp/v2/media/${data.id}`, {
        method: 'POST',
        body: { alt_text: input.altText, title: input.title ?? undefined },
      })
      if (patch.status >= 200 && patch.status < 300) {
        altApplied = (patch.data as { alt_text?: string } | null)?.alt_text ?? input.altText
      }
    } else if (input.title) {
      const patch = await wpCall(rest, site, `/wp/v2/media/${data.id}`, { method: 'POST', body: { title: input.title } })
      if (patch.status >= 200 && patch.status < 300) altApplied = null
    }

    return {
      remoteId: String(data.id),
      remoteUrl: data.source_url ?? null,
      detail: {
        id: data.id,
        mime: data.mime_type ?? input.contentType,
        mediaType: data.media_type ?? null,
        filename: input.filename,
        bytes: input.bytes.byteLength,
        altText: altApplied,
      },
    }
  },
  async test(site) {
    const base = trimBase(site.baseUrl)
    if (!base) return { ok: false, message: '缺少 base_url' }
    if (!site.username || !site.secret) return { ok: false, message: '缺少用户名或应用密码' }
    try {
      const rest = await wordpressRestBase(base)
      const res = await fetch(rest.restUrl('/wp/v2/users/me', { context: 'edit' }), {
        headers: { Authorization: basicAuth(site.username, site.secret) },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      if (res.ok) {
        const text = await res.text()
        try {
          const me = JSON.parse(text) as { name?: string; slug?: string; id?: number }
          return {
            ok: true,
            message: `认证通过:${me.name ?? me.slug ?? 'unknown'}(REST 入口 ${rest.pretty ? '/wp-json' : '?rest_route='})`,
            detail: { id: me.id, restRoute: rest.pretty ? 'pretty' : 'plain' },
          }
        } catch {
          // 200 但不是 JSON:多半是固定链接/REST 入口配置问题,把实际内容类型说出来
          const ct = res.headers.get('content-type') ?? 'unknown'
          return {
            ok: false,
            message:
              `站点返回 200 但不是 JSON(content-type: ${ct}),说明 REST 入口不对或已被安全插件改写。` +
              `请检查固定链接设置,或确认 /wp-json 未被拦截。`,
          }
        }
      }
      const text = await res.text()
      return { ok: false, message: wordpressAuthHint(base, res.status, text) }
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
