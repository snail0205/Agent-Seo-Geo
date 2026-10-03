/**
 * 极简 HTML 消毒器 —— 只服务于「把库里的正文渲染成对外公开页面」这一条路径。
 *
 * 为什么需要它:正文来自「模型生成 + 人工编辑 + RAG 抓回的第三方页面」,而
 * `/blog/:id` 是与管理后台**同源**的公开页。正文里的 `<script>` 会在该源上执行,
 * 于是可以带着用户的 httpOnly 会话去调 /api(会话 Cookie 挡得住"偷令牌",挡不住
 * "以你的身份发请求")。这是存储型 XSS,靠前端转义救不了,必须在服务端渲染这一层挡住。
 *
 * 为什么不用 sanitize-html / DOMPurify:
 * 1) 可靠实现要拖进 jsdom 之类的大依赖,而这里只需要挡住脚本执行;
 * 2) 内容来源不是任意陌生用户提交,是自家生成/编辑的正文;
 * 3) **真正兜底的是同一响应上的 CSP**(见 main.ts 的脚本源白名单),
 *    本函数漏掉一个变形,浏览器依然不会执行脚本。
 *
 * 分工是刻意的:本函数负责「让输出干净」,CSP 负责「就算不干净也不能执行」。
 * 两层都要有,只有其中一层都不算安全 —— 反过来,只有 CSP 也不够(某些老浏览器/嵌入场景),
 * 所以不在这里偷懒。
 */

/** 整段删除的元素:能执行脚本,或能改变文档语义(head 注入/表单外发) */
const DROP_ELEMENTS = [
  'script',
  'style',
  'iframe',
  'frame',
  'frameset',
  'object',
  'embed',
  'applet',
  'form',
  'input',
  'button',
  'textarea',
  'select',
  'option',
  'base',
  'link',
  'meta',
  'template',
  'noscript',
  'title',
]

/** 携带 URL 的属性:需要逐个校验协议 */
const URL_ATTRS = [
  'href',
  'src',
  'srcset',
  'xlink:href',
  'action',
  'formaction',
  'poster',
  'background',
  'cite',
  'data',
  'dynsrc',
  'lowsrc',
]

/** 常见 HTML 实体反向解码:攻击者会用 &#106;avascript: 这类写法绕过字符串匹配 */
function decodeEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);?/g, (_, dec: string) => String.fromCodePoint(Number(dec)))
    .replace(/&(?:colon|tab|newline|sol|bsol);/gi, (m) => {
      const map: Record<string, string> = { colon: ':', tab: '\t', newline: '\n', sol: '/', bsol: '\\' }
      return map[m.slice(1, -1).toLowerCase()] ?? m
    })
    .replace(/&amp;/gi, '&')
}

/**
 * 判断 URL 是否危险。判定前先做两件归一化:
 * - 去掉所有空白与控制字符:`java\tscript:` / `java\nscript:` 在浏览器里等同于 `javascript:`;
 * - 解码实体:`&#106;avascript:` / `&colon;` 同理。
 * data: 只放行图片(其余 data: 可以承载 HTML 文档)。
 */
export function isDangerousUrl(raw: string): boolean {
  const v = decodeEntities(raw)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0020\u007f]+/g, '')
    .toLowerCase()
  if (v.startsWith('javascript:') || v.startsWith('vbscript:')) return true
  if (v.startsWith('data:')) return !v.startsWith('data:image/')
  return false
}

/** 删除成对与自闭合形式的目标元素;循环到稳定以对抗 <scr<script>ipt> 这类嵌套变形 */
function dropElements(html: string): string {
  let out = html
  for (let round = 0; round < 6; round += 1) {
    const before = out
    for (const tag of DROP_ELEMENTS) {
      const paired = new RegExp(`<\\s*${tag}\\b[^>]*>[\\s\\S]*?<\\s*/\\s*${tag}\\s*>`, 'gi')
      const leftover = new RegExp(`<\\s*/?\\s*${tag}\\b[^>]*>`, 'gi')
      out = out.replace(paired, '').replace(leftover, '')
    }
    if (out === before) break
  }
  return out
}

/** 删除 on* 事件属性与 srcdoc(它们都能直接执行脚本) */
function dropEventHandlers(html: string): string {
  return html
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
    .replace(/\ssrcdoc\s*=\s*"[^"]*"/gi, '')
    .replace(/\ssrcdoc\s*=\s*'[^']*'/gi, '')
    .replace(/\ssrcdoc\s*=\s*[^\s>]+/gi, '')
}

/** 校验 URL 属性:危险协议的整个属性直接摘掉(保留标签本身,不破坏正文结构) */
function dropDangerousUrls(html: string): string {
  let out = html
  for (const attr of URL_ATTRS) {
    const pattern = new RegExp(`(\\s${attr}\\s*=\\s*)("[^"]*"|'[^']*'|[^\\s>]+)`, 'gi')
    out = out.replace(pattern, (whole, prefix: string, rawValue: string) => {
      const quote = rawValue[0] === '"' || rawValue[0] === "'" ? rawValue[0] : ''
      const value = quote ? rawValue.slice(1, -1) : rawValue
      // srcset 是逗号分隔的候选列表:任一项危险就整条摘掉
      const candidates = attr === 'srcset' ? value.split(',') : [value]
      const bad = candidates.some((c) => isDangerousUrl(c.trim().split(/\s+/)[0] ?? ''))
      return bad ? '' : `${prefix}${quote}${value}${quote}`
    })
  }
  return out
}

/** 摘掉 style 属性里的 expression()/javascript:(老 IE 与部分解析器的执行面) */
function dropDangerousCss(html: string): string {
  return html
    .replace(/\sstyle\s*=\s*"[^"]*"/gi, (m) => (/expression\s*\(|javascript\s*:/i.test(m) ? '' : m))
    .replace(/\sstyle\s*=\s*'[^']*'/gi, (m) => (/expression\s*\(|javascript\s*:/i.test(m) ? '' : m))
}

/**
 * 消毒入口。反复应用直到输出稳定,避免单次替换后新拼接出可执行的片段。
 */
export function sanitizeArticleHtml(html: string | null | undefined): string {
  if (!html) return ''
  let out = String(html)
  for (let round = 0; round < 6; round += 1) {
    const before = out
    out = dropDangerousCss(dropDangerousUrls(dropEventHandlers(dropElements(out))))
    if (out === before) break
  }
  return out
}

/**
 * 公开页面用的安全响应头。
 *
 * CSP 里刻意不写 script-src 的 'unsafe-inline'/域名,而是靠 `default-src 'none'` 兜住 ——
 * 也就是说这个页面**根本不允许执行脚本**,哪怕消毒器漏了某个变形。
 * img-src 放开 https 是因为 SEO 正文常引用外链图片;style-src 放开 inline 是因为
 * 页面自带 <style> 且行内样式在正文里很常见。
 */
export function publicPageSecurityHeaders(): Record<string, string> {
  return {
    'Content-Security-Policy':
      "default-src 'none'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
  }
}
