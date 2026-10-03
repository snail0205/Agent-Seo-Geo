/**
 * ACL 核心判定的单元测试(跨项目越权)。
 *
 * 运行:cd nestjs-api && npm run build && npm test
 *
 * 为什么必须有:守卫读的是**原始 body**(body-parser 之后、ValidationPipe 之前),
 * 而 ValidationPipe 的 whitelist 会把 DTO 未声明的 project_id 静默剥离 ——
 * 业务层根本看不到它。所以"声明值是否可信"这件事只能在守卫这一层判,
 * 判错的后果是「带上自己有权限的 project_id、却按路径 id 去改别人项目的资源」。
 *
 * 这类越权在端到端校验里很难覆盖(它需要两个项目 + 两个账号 + 一个故意的畸形请求),
 * 所以把判定抽成纯函数后在这里穷举。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { decideProjectId, pathTarget } = require('../dist/modules/projects/project-scope.guard.js')

test('声明值与资源真实归属一致 → 放行,并按真实归属鉴权', () => {
  const d = decideProjectId({ declared: 5, realProjectId: 5 })
  assert.equal(d.mismatch, false)
  assert.equal(d.projectId, 5)
})

test('声明了别的项目、但资源属于他人项目 → 拒绝(这就是越权点)', () => {
  // 攻击者用自己有权限的项目 5 通过守卫,路径上却是项目 9 的文章 12
  const d = decideProjectId({ declared: 5, realProjectId: 9 })
  assert.equal(d.mismatch, true, '不一致必须判为 mismatch,不能放行')
  assert.equal(d.projectId, null)
})

test('不带 project_id 时按资源真实归属鉴权(不能因此放行)', () => {
  const d = decideProjectId({ declared: null, realProjectId: 9 })
  assert.equal(d.mismatch, false)
  assert.equal(d.projectId, 9, '真实归属是权威')
})

test('资源不存在 → 不替代业务层报错,按声明值鉴权', () => {
  const d = decideProjectId({ declared: 5, realProjectId: null })
  assert.equal(d.mismatch, false)
  assert.equal(d.projectId, 5)
})

test('资源不存在且没有声明值 → 判定不出项目(调用方据此 403)', () => {
  const d = decideProjectId({ declared: null, realProjectId: null })
  assert.equal(d.projectId, null)
  assert.equal(d.mismatch, false)
})

test('资源自身没有项目归属(project_id 为空)→ 退回声明值', () => {
  const d = decideProjectId({ declared: 7, realProjectId: null })
  assert.equal(d.projectId, 7)
})

// ---------- 路径解析 ----------

test('解析 /api/<resource>/<id> 的各种形态', () => {
  assert.deepEqual(pathTarget('/api/articles/12'), { resource: 'articles', id: 12 })
  // 带子路径的动作接口必须也能解析(漏掉就会静默放行)
  assert.deepEqual(pathTarget('/api/articles/12/submit'), { resource: 'articles', id: 12 })
  assert.deepEqual(pathTarget('/api/tasks/9/cancel'), { resource: 'tasks', id: 9 })
  assert.deepEqual(pathTarget('/api/citations/3'), { resource: 'citations', id: 3 })
})

test('非资源路径返回 null(由 service 自己校验归属)', () => {
  // 集合接口没有 id,只能靠请求里的 project_id
  assert.equal(pathTarget('/api/articles'), null)
  // cms 不在反查名单里:它的站点按 (id, projectId) 在 service 层过滤
  assert.equal(pathTarget('/api/cms/sites/7'), null)
  // 非资源模块
  assert.equal(pathTarget('/api/reports/overview'), null)
  // 数字 id 但不是 /api/<resource>/<id> 的形状
  assert.equal(pathTarget('/api/auth/users'), null)
  // 尾随斜杠与查询串(preparePath 会去掉查询串,这里直接给已规范化的形式)
  assert.deepEqual(pathTarget('/api/audits/4'), { resource: 'audits', id: 4 })
})

test('路径里的 id 必须是纯数字,避免把动作名当成 id', () => {
  assert.equal(pathTarget('/api/articles/generate'), null)
  assert.equal(pathTarget('/api/articles/12abc'), null)
})
