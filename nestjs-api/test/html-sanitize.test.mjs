/**
 * HTML 消毒器的单元测试。
 *
 * 运行:cd nestjs-api && npm run build && npm test
 * 跑的是编译产物 dist/common/html-sanitize.js —— 与线上执行的完全同一份代码,
 * 且不引入任何新的测试框架依赖(Node 自带 node:test)。
 *
 * 为什么这些用例重要:/blog/:id 是与后台同源的公开页,正文里残留一个可执行片段
 * 就是存储型 XSS。端到端校验只会走"正常正文"的happy path,绕过变形(实体编码、
 * 制表符、嵌套标签)只能靠这里逐条固定住。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { sanitizeArticleHtml, isDangerousUrl, publicPageSecurityHeaders } = require('../dist/common/html-sanitize.js')

const has = (out, needle) => String(out).toLowerCase().includes(needle.toLowerCase())

test('script 标签被整段删除,正常内容不受影响', () => {
  const out = sanitizeArticleHtml('<p>before</p><script>alert(1)</script><p>after</p>')
  assert.ok(!has(out, '<script'), out)
  assert.ok(has(out, 'before') && has(out, 'after'), out)
})

test('嵌套变形 <scr<script>ipt> 也被删除', () => {
  assert.ok(!has(sanitizeArticleHtml('<scr<script>ipt>alert(1)</script>'), '<script'))
})

test('onerror 等事件属性被摘掉,img 标签保留', () => {
  const out = sanitizeArticleHtml('<img src="https://a/b.png" onerror="alert(1)">')
  assert.ok(!has(out, 'onerror'), out)
  assert.ok(has(out, '<img'), out)
})

test('href="javascript:" 被摘掉', () => {
  assert.ok(!has(sanitizeArticleHtml('<a href="javascript:alert(1)">x</a>'), 'javascript'))
})

test('制表符绕过 java\\tscript: 被摘掉', () => {
  // 浏览器把 java\tscript: 当作 javascript:,只做字面量匹配会漏
  assert.ok(!has(sanitizeArticleHtml('<a href="java\tscript:alert(1)">x</a>'), 'javascript'))
})

test('实体绕过 &#106;avascript: 被摘掉', () => {
  assert.ok(!has(sanitizeArticleHtml('<a href="&#106;avascript:alert(1)">x</a>'), 'javascript'))
})

test('iframe / object / embed 被删除', () => {
  const out = sanitizeArticleHtml('<iframe src="https://evil"></iframe><object data="x"></object><embed src="y">')
  assert.ok(!has(out, 'iframe') && !has(out, 'object') && !has(out, 'embed'), out)
})

test('style 里的 expression() 被摘掉', () => {
  assert.ok(!has(sanitizeArticleHtml('<div style="width:expression(alert(1))">x</div>'), 'expression'))
})

test('body 里的 meta 被删除(防止伪造 AI 披露标记)', () => {
  const out = sanitizeArticleHtml('<meta name="ai-generated" content="false"><p>x</p>')
  assert.ok(!has(out, 'ai-generated'), out)
  assert.ok(has(out, '<p>x</p>'), out)
})

test('srcdoc 被摘掉', () => {
  assert.ok(!has(sanitizeArticleHtml('<div srcdoc="<script>alert(1)</script>">x</div>'), '<script'))
})

test('正常 SEO 正文原样保留(不做过度清洗)', () => {
  const html =
    '<h2>小标题</h2><p>正文<b>加粗</b></p><ul><li>项</li></ul>' +
    '<img src="https://cdn.example.com/a.png" alt="图"><a href="https://example.com/page">链接</a>'
  assert.equal(sanitizeArticleHtml(html), html)
})

test('data:image 放行,data:text/html 拦截', () => {
  assert.equal(isDangerousUrl('data:image/png;base64,AAA'), false)
  assert.equal(isDangerousUrl('data:text/html,<script>'), true)
})

test('空输入返回空串', () => {
  assert.equal(sanitizeArticleHtml(null), '')
  assert.equal(sanitizeArticleHtml(''), '')
})

test('公开页安全头:安全关键项必须在场', () => {
  const headers = publicPageSecurityHeaders()
  // CSP 里没有 script-src 白名单,靠 default-src none 兜住 —— 这是消毒之外的第二层
  assert.ok(headers['Content-Security-Policy'].includes("default-src 'none'"), headers['Content-Security-Policy'])
  assert.ok(!headers['Content-Security-Policy'].includes('unsafe-inline; script'), 'script-src 不该放开')
  assert.equal(headers['X-Content-Type-Options'], 'nosniff')
  assert.equal(headers['X-Frame-Options'], 'DENY')
})
