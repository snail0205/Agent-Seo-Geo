/**
 * 出站地址白名单(SSRF)的单元测试,判定表读 infra/ssrf-vectors.json。
 *
 * 为什么判定表要两侧共用:抓取发生在 NestJS 与 Python 两侧,RAG 入库走 Python、
 * 站内审计/外链/媒体导入走 NestJS —— 只要一边被放宽(比如为了本地 mock 站点
 * 把默认值改成"允许内网"),**所有端到端校验都会继续通过**(它们本来就跑在
 * 127.0.0.1 上,根本发现不了)。这条防线只能靠单元测试守住,而且必须两侧同表。
 *
 * 前置:先 npm run build(nest build)。测试直接 require dist。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const require = (await import('node:module')).createRequire(import.meta.url)
const vectors = JSON.parse(readFileSync(fileURLToPath(new URL('../../infra/ssrf-vectors.json', import.meta.url)), 'utf8'))

// 必须能 import 到 dist,否则说明没先 build
const { assertUrlAllowed, isBlockedIp, parseIpv6, UnsafeUrlError } = require('../dist/common/url-guard.js')
const { crawlFetch, clearCrawlCache } = require('../dist/common/crawl-policy.js')

/** 测试用解析器:与 Python 侧 mock socket.getaddrinfo 等价 */
function resolverReturning(addresses) {
  return async () => addresses
}
function resolverThrowing(message) {
  return async () => {
    throw Object.assign(new Error(message), { code: 'ENOTFOUND' })
  }
}

function withEnv(values, fn) {
  const saved = new Map()
  for (const [k, v] of Object.entries(values)) {
    saved.set(k, process.env[k])
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  const restore = () => {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
  try {
    const out = fn()
    if (out instanceof Promise) return out.finally(restore)
    restore()
    return out
  } catch (e) {
    restore()
    throw e
  }
}

/** 默认配置:拒绝内网(向量表就是按这个配置写的) */
const DEFAULT_ENV = { CRAWL_ALLOW_PRIVATE_HOSTS: undefined }

async function assertBlocked(url, why) {
  await assert.rejects(
    () => assertUrlAllowed(url, resolverReturning(['93.184.216.34'])),
    (e) => e instanceof UnsafeUrlError,
    `${why} 应被拒绝:${url}`,
  )
}

test('出站白名单:字面量地址与协议与共享向量逐条一致', async () => {
  assert.ok(vectors.urls.length >= 30, '向量表条目太少,防线没有被真正覆盖')
  await withEnv(DEFAULT_ENV, async () => {
    for (const row of vectors.urls) {
      if (row.blocked) {
        await assertBlocked(row.url, row.why)
      } else {
        await assertUrlAllowed(row.url, resolverReturning(['93.184.216.34']))
      }
    }
  })
})

test('出站白名单:域名解析结果按共享向量判定(含 DNS 失败 fail closed)', async () => {
  await withEnv(DEFAULT_ENV, async () => {
    for (const row of vectors.hostRules) {
      const resolve = row.resolveError ? resolverThrowing('ENOTFOUND') : resolverReturning(row.resolvesTo)
      if (row.blocked) {
        await assert.rejects(() => assertUrlAllowed(row.url, resolve), (e) => e instanceof UnsafeUrlError, row.why)
      } else {
        await assertUrlAllowed(row.url, resolve)
      }
    }
  })
})

test('IP 判定与解析:IPv4-mapped、IPv6 简写与非法输入', () => {
  // IPv4-mapped 必须按内嵌的 IPv4 判定,否则 http://[::ffff:127.0.0.1]/ 就是绕过口
  assert.equal(isBlockedIp('::ffff:7f00:1'), true, '::ffff:127.0.0.1 应判定为内网')
  assert.equal(isBlockedIp('::ffff:808:808'), false, '::ffff:8.8.8.8 是公网')
  assert.equal(isBlockedIp('127.0.0.1'), true)
  assert.equal(isBlockedIp('8.8.8.8'), false)
  assert.equal(isBlockedIp('192.168.0.1'), true)
  assert.equal(isBlockedIp('172.32.0.1'), false, '172.32 已出私有段,不能误杀')
  assert.equal(isBlockedIp('100.64.0.1'), true, 'CGNAT:两侧统一拒绝')
  assert.equal(isBlockedIp('fe80::1'), true)
  assert.equal(isBlockedIp('2001:4860:4860::8888'), false)
  assert.equal(isBlockedIp('2001:db8::1'), true)
  assert.equal(isBlockedIp('240.0.0.1'), true)

  // 解析器自身的边界:非法输入必须返回 null,而不是猜一个地址出来
  assert.equal(parseIpv6('not-an-ip'), null)
  assert.equal(parseIpv6('1:2:3:4:5:6:7:8:9'), null)
  assert.equal(parseIpv6('::1::2'), null)
  assert.equal(parseIpv6('12345::1'), null)
  assert.deepEqual(parseIpv6('::1')?.slice(12), [0, 0, 0, 1])
  assert.deepEqual(parseIpv6('::ffff:127.0.0.1')?.slice(12), [127, 0, 0, 1])
})

test('开关:显式打开后允许内网(本地/CI 跑 mock 站点的唯一出口)', async () => {
  await withEnv({ CRAWL_ALLOW_PRIVATE_HOSTS: 'true' }, async () => {
    await assertUrlAllowed('http://127.0.0.1:8123/page.html', resolverReturning(['127.0.0.1']))
  })
  await withEnv(DEFAULT_ENV, async () => {
    await assertBlocked('http://127.0.0.1:8123/page.html', '默认必须拒绝环回')
  })
})

test('开关:白名单写法只放开指定目标,其余内网照旧被拒', async () => {
  // 这是"端到端校验不必关掉整条防线"的关键:只放开 mock 站点的 host:port
  await withEnv({ CRAWL_ALLOW_PRIVATE_HOSTS: '127.0.0.1:8123' }, async () => {
    await assertUrlAllowed('http://127.0.0.1:8123/page.html', resolverReturning(['127.0.0.1']))
    await assertBlocked('http://127.0.0.1:9999/other.html', '只放开了 8123,别的端口仍要拒')
    await assertBlocked('http://169.254.169.254/latest/meta-data/', '云元数据不在白名单里')
    await assertBlocked('http://10.0.0.5/x', '内网地址不在白名单里')
  })
  await withEnv({ CRAWL_ALLOW_PRIVATE_HOSTS: 'localhost' }, async () => {
    await assertUrlAllowed('http://localhost:9999/x', resolverReturning(['127.0.0.1']))
  })
})

/**
 * 重定向逐跳校验。这是 SSRF 里最容易被漏掉的一环:第一跳是"干净"的公网地址,
 * 过完白名单再 302 到 169.254.169.254 —— `redirect: 'follow'` 会让第二跳
 * 完全不被检查。Python 侧(crawl_policy.get)一直有这么一条用例,NestJS 侧
 * 此前连防线都没有。
 *
 * 用替身 fetch 而不是真起服务:第一跳必须是公网地址才算数,而真起服务只能在
 * 127.0.0.1 上(那就得打开 CRAWL_ALLOW_PRIVATE_HOSTS,一打开整条防线就全关了,
 * 用例也就验不到任何东西)。Python 侧同样是用替身 httpx.Client 做的。
 */
test('重定向:第二跳跳到内网时被拦下,且真的没有发出第二次请求', async () => {
  const realFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/secret' } })
  }
  try {
    await withEnv(
      { CRAWL_ALLOW_PRIVATE_HOSTS: undefined, CRAWL_ROBOTS_ENABLED: 'false', CRAWL_MIN_INTERVAL_MS: '0', CRAWL_DISTRIBUTED_LIMIT: 'false' },
      async () => {
        clearCrawlCache()
        await assert.rejects(
          () => crawlFetch('http://93.184.216.34/redirect-me'),
          (e) => e instanceof UnsafeUrlError,
          '重定向到 169.254.169.254 必须被拒绝',
        )
      },
    )
    assert.deepEqual(calls, ['http://93.184.216.34/redirect-me'], '被拒绝的跳数不应该真的发出请求')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('重定向:正常公网跳转照常跟随,且每一跳都重新过校验', async () => {
  const realFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    if (calls.length === 1) {
      return new Response(null, { status: 301, headers: { location: '/moved-here' } })
    }
    return new Response('<html>ok</html>', { status: 200, headers: { 'content-type': 'text/html' } })
  }
  try {
    await withEnv(
      { CRAWL_ALLOW_PRIVATE_HOSTS: undefined, CRAWL_ROBOTS_ENABLED: 'false', CRAWL_MIN_INTERVAL_MS: '0', CRAWL_DISTRIBUTED_LIMIT: 'false' },
      async () => {
        clearCrawlCache()
        const res = await crawlFetch('http://93.184.216.34/page')
        assert.equal(res.status, 200)
        assert.equal(await res.text(), '<html>ok</html>')
      },
    )
    assert.deepEqual(calls, ['http://93.184.216.34/page', 'http://93.184.216.34/moved-here'], '相对 Location 要按当前地址解析')
  } finally {
    globalThis.fetch = realFetch
  }
})

test('重定向:次数超限时明确放弃(与 Python 侧同一口径)', async () => {
  const realFetch = globalThis.fetch
  let n = 0
  globalThis.fetch = async () => {
    n += 1
    return new Response(null, { status: 302, headers: { location: '/loop' } })
  }
  try {
    await withEnv(
      {
        CRAWL_ALLOW_PRIVATE_HOSTS: undefined,
        CRAWL_ROBOTS_ENABLED: 'false',
        CRAWL_MIN_INTERVAL_MS: '0',
        CRAWL_DISTRIBUTED_LIMIT: 'false',
        CRAWL_MAX_REDIRECTS: '3',
      },
      async () => {
        clearCrawlCache()
        await assert.rejects(
          () => crawlFetch('http://93.184.216.34/loop'),
          (e) => e.name === 'CrawlDeniedError' && /重定向次数超过/.test(e.message),
        )
      },
    )
    assert.equal(n, 4, '超过上限(3)后不再发请求:首次 + 3 次跟随')
  } finally {
    globalThis.fetch = realFetch
  }
})
