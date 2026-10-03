/**
 * robots.txt 判定规则的单元测试(与 Python 侧共用同一份向量)。
 *
 * 为什么必须有这套:抓取合规的规则在 NestJS 与 Python 各有一份实现,而**两侧不一致
 * 不会以报错的形式暴露** —— 只会表现为"同一个站点,一边抓得到一边抓不到",很难定位。
 * 向量文件(infra/robots-vectors.json)是唯一事实来源,两边各自跑同一组用例。
 *
 * 通配符用例尤其重要:上一版只做前缀匹配,`Disallow: /*.pdf$` 会被当成字面量前缀,
 * 结果是**偏宽松**(该禁的没禁)。
 *
 * 前置:npm run build(测试从 dist 加载编译产物,与仓库既有测试一致)
 * 运行:npm test(cwd=nestjs-api,node --test)
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

let crawlPolicy
try {
  crawlPolicy = require('../dist/common/crawl-policy.js')
} catch (e) {
  throw new Error(`加载 dist/common/crawl-policy.js 失败(先跑 npm run build):${e.message}`)
}

const vectorsPath = fileURLToPath(new URL('../../infra/robots-vectors.json', import.meta.url))
const vectors = JSON.parse(readFileSync(vectorsPath, 'utf8'))

test('robots 规则:与共享向量逐条一致(含 * 通配与 $ 锚点)', () => {
  const failures = []
  for (const c of vectors.cases) {
    const rules = crawlPolicy.parseRobots(c.robots, vectors.userAgent)
    const allowed = crawlPolicy.robotsAllowsPath(c.path, rules)
    if (allowed !== c.allowed) {
      failures.push(`${c.name}:path=${c.path} 期望 ${c.allowed} 实际 ${allowed}`)
    }
  }
  assert.deepEqual(failures, [], failures.join(' ; '))
})

test('robots Crawl-delay:与共享向量一致(秒)', () => {
  const failures = []
  for (const c of vectors.crawlDelayCases) {
    const rules = crawlPolicy.parseRobots(c.robots, vectors.userAgent)
    const seconds = rules.crawlDelayMs == null ? null : rules.crawlDelayMs / 1000
    if (seconds !== c.seconds) {
      failures.push(`${c.name}:期望 ${c.seconds} 实际 ${seconds}`)
    }
  }
  assert.deepEqual(failures, [], failures.join(' ; '))
})

test('单条规则匹配:通配符与锚点的边界', () => {
  assert.equal(crawlPolicy.ruleMatchesPath('/a/b.pdf', '/*.pdf$'), true)
  assert.equal(crawlPolicy.ruleMatchesPath('/a/b.pdf.html', '/*.pdf$'), false)
  assert.equal(crawlPolicy.ruleMatchesPath('/a/b.pdf.x', '/*.pdf'), true, '无 $ 时是前缀匹配')
  assert.equal(crawlPolicy.ruleMatchesPath('/a/x/b', '/a/*/b'), true)
  assert.equal(crawlPolicy.ruleMatchesPath('/a//b', '/a/*/b'), true, '* 可匹配空序列')
  assert.equal(crawlPolicy.ruleMatchesPath('/anything', ''), false, '空规则不匹配任何路径')
})

test('具体度:更长(更具体)的规则优先,等长时 Allow 胜', () => {
  const rules = crawlPolicy.parseRobots('User-agent: *\nDisallow: /a/\nAllow: /a/b/\n', vectors.userAgent)
  assert.equal(crawlPolicy.robotsAllowsPath('/a/x', rules), false)
  assert.equal(crawlPolicy.robotsAllowsPath('/a/b/x', rules), true, '更长的 Allow 覆盖更短的 Disallow')

  const tie = crawlPolicy.parseRobots('User-agent: *\nDisallow: /t\nAllow: /t\n', vectors.userAgent)
  assert.equal(crawlPolicy.robotsAllowsPath('/t', tie), true, '等长时 Allow 胜')
})
