/**
 * A3「消除死导航」浏览器校验。
 *
 * 背景:侧边栏此前挂着两个没有对应 <Route> 的入口 —— `/ai-overview`(还带着 "New" 徽标)
 * 与 `/alerts`。点进去落到通配路由,渲染一句 "This section is coming soon."。
 * 这类缺陷静态检查抓不到(tsc 不管路由,构建也照样过),只有真的点一遍才会露出来。
 *
 * 做法刻意不是"读源码里有没有 Route 定义",而是**从渲染出来的侧边栏里取导航项**,
 * 逐个真实跳转并断言:页面没有渲染占位符、有实际内容、且没有抛异常。
 * 这样将来任何人往导航里加一个没实现的入口,这条校验都会红。
 *
 * 前置:Chrome 以 --remote-debugging-port=9222 启动;前端 dev(5600)、BFF(3000) 在跑。
 * 用法:node scripts/ui-check-nav.mjs
 */
const APP = process.env.UI_BASE || 'http://localhost:5600'
const CDP = process.env.CDP_BASE || 'http://127.0.0.1:9222'
const EMAIL = process.env.SEOGEO_EMAIL || 'admin@user.com'
const PASSWORD = process.env.SEOGEO_PASSWORD || '12345678'

/** 占位页的文案:任何导航项落到它上面都算失败 */
const PLACEHOLDER_TEXT = 'This section is coming soon'

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

class Cdp {
  constructor(ws) {
    this.ws = ws
    this.seq = 0
    this.pending = new Map()
    /** 页面抛出的未捕获异常,按当前路由归集 */
    this.exceptions = []
    ws.onmessage = (ev) => {
      let msg
      try {
        msg = JSON.parse(ev.data)
      } catch {
        return
      }
      if (msg.method === 'Runtime.exceptionThrown') {
        const d = msg.params?.exceptionDetails
        this.exceptions.push(d?.exception?.description || d?.text || 'unknown exception')
        return
      }
      const slot = msg.id && this.pending.get(msg.id)
      if (!slot) return
      this.pending.delete(msg.id)
      if (msg.error) slot.reject(new Error(msg.error.message))
      else slot.resolve(msg.result)
    }
  }

  static async attach() {
    const list = await (await fetch(`${CDP}/json/list`)).json()
    const page = list.find((t) => t.type === 'page')
    if (!page?.webSocketDebuggerUrl) throw new Error('找不到可用的 CDP page target')
    const ws = new WebSocket(page.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => {
      ws.onopen = resolve
      ws.onerror = () => reject(new Error(`CDP 连接失败: ${page.webSocketDebuggerUrl}`))
    })
    return new Cdp(ws)
  }

  send(method, params = {}, timeoutMs = 60000) {
    const id = ++this.seq
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`CDP 超时: ${method}`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer)
          resolve(v)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }

  async eval(expression, timeoutMs = 30000) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs)
    if (r.exceptionDetails) {
      throw new Error(`页面脚本异常: ${r.exceptionDetails.text}`)
    }
    return r.result.value
  }

  /** 关闭 CDP 连接:不关的话 node 事件循环一直活着,脚本不退出会卡死整条流水线(ci-local 用 spawnSync) */
  close() {
    try {
      this.ws.close()
    } catch {
      /* 可能已关闭 */
    }
  }

  async waitFor(expression, { label, timeoutMs = 60000, intervalMs = 600 } = {}) {
    const deadline = Date.now() + timeoutMs
    let last
    for (;;) {
      try {
        last = await this.eval(expression)
        if (last) return last
      } catch (e) {
        last = `异常:${e.message}`
      }
      if (Date.now() > deadline) throw new Error(`等待超时(${label ?? expression}): 最后结果 ${JSON.stringify(last)}`)
      await sleep(intervalMs)
    }
  }
}

const textOf = (needle) => `(document.body.innerText || '').includes(${JSON.stringify(needle)})`

const setInput = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)})
  if (!el) return false
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
  setter.call(el, ${JSON.stringify(value)})
  el.dispatchEvent(new Event('input', { bubbles: true }))
  return true
})()`

/** 从**渲染出来的**侧边栏取导航项(而不是读源码里的常量) */
const readNav = `(() => {
  const links = [...document.querySelectorAll('aside a[href^="/"]')]
  return links.map((a) => ({
    href: a.getAttribute('href'),
    label: (a.textContent || '').replace(/\\s+/g, ' ').trim(),
  }))
})()`

const pageSnapshot = `(() => ({
  text: (document.body.innerText || ''),
  hasLoginForm: !!document.querySelector('input[type=email]'),
}))()`

async function main() {
  const cdp = await Cdp.attach()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  // 侧边栏是 hidden md:flex:窄视口下导航根本渲染不出来
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  })

  await cdp.send('Page.navigate', { url: `${APP}/` })
  await cdp.waitFor(`document.readyState === 'complete'`, { label: '页面加载', timeoutMs: 60000 })

  const needLogin = await cdp.waitFor(
    `!!document.querySelector('input[type=email]') ? true : (!!document.querySelector('aside a[href]') ? 'already' : false)`,
    { label: '登录页或应用外壳', timeoutMs: 60000 },
  )
  if (needLogin !== 'already') {
    await cdp.eval(setInput('input[type=email]', EMAIL))
    await cdp.eval(setInput('input[type=password]', PASSWORD))
    await cdp.eval(`document.querySelector('form').requestSubmit()`)
    await cdp.waitFor(`!document.querySelector('input[type=email]')`, { label: '登录完成', timeoutMs: 60000 })
    check('登录会话建立', true, EMAIL)
    await cdp.send('Page.navigate', { url: `${APP}/` })
    await cdp.waitFor(`document.readyState === 'complete'`, { label: '外壳加载', timeoutMs: 60000 })
  } else {
    check('已有可用会话(Cookie)', true)
  }

  await cdp.waitFor(`document.querySelectorAll('aside a[href^="/"]').length > 0`, {
    label: '侧边栏渲染',
    timeoutMs: 60000,
  })
  const nav = await cdp.eval(readNav)
  console.log(`\n侧边栏共 ${nav.length} 个导航入口: ${nav.map((n) => `${n.label}(${n.href})`).join(', ')}\n`)

  check('侧边栏导航项数量合理(>= 10)', nav.length >= 10, `${nav.length} 项`)

  // 这两个是这次要消灭的死链:必须已经换成真实页面
  const hrefs = nav.map((n) => n.href)
  check('导航里不再有 /ai-overview 死链', !hrefs.includes('/ai-overview'), hrefs.includes('/ai-overview') ? '仍存在' : '已移除')
  check('导航里有真实的 /alerts 入口', hrefs.includes('/alerts'), hrefs.includes('/alerts') ? '存在' : '缺失')
  check(
    '导航里有 /ai-visibility 入口(AI 可见性总览)',
    hrefs.includes('/ai-visibility'),
    hrefs.includes('/ai-visibility') ? '存在' : '缺失',
  )

  // ---------- 逐个真实跳转 ----------
  console.log('— 逐个导航项真实跳转 —')
  const dead = []
  const empty = []
  const crashed = []

  for (const item of nav) {
    cdp.exceptions.length = 0
    await cdp.send('Page.navigate', { url: `${APP}${item.href}` })
    try {
      await cdp.waitFor(`document.readyState === 'complete'`, { label: `${item.href} 加载`, timeoutMs: 45000 })
      // 给页面自己的数据请求一点时间(各页面都是挂载后异步拉数据)
      await sleep(1200)
      const snap = await cdp.eval(pageSnapshot)
      const text = snap.text || ''

      if (snap.hasLoginForm) {
        crashed.push(`${item.href}(被踢回登录页)`)
        continue
      }
      if (text.includes(PLACEHOLDER_TEXT)) {
        dead.push(`${item.href}(${item.label})`)
        continue
      }
      // 占位页只有一行字;真实页面都有侧边栏 + 标题 + 内容,阈值取 200 足够区分
      if (text.replace(/\s+/g, '').length < 200) {
        empty.push(`${item.href}(${text.replace(/\s+/g, ' ').slice(0, 60)})`)
      }
    } catch (e) {
      crashed.push(`${item.href}(${e instanceof Error ? e.message : e})`)
      continue
    }
    if (cdp.exceptions.length > 0) {
      crashed.push(`${item.href}(页面异常: ${cdp.exceptions[0].split('\n')[0].slice(0, 80)})`)
    }
  }

  check(
    `所有 ${nav.length} 个导航项都不会落到"coming soon"占位页`,
    dead.length === 0,
    dead.length ? `仍是死链: ${dead.join(', ')}` : '无死链',
  )
  check(
    '所有导航项都渲染出实际内容(不是空壳)',
    empty.length === 0,
    empty.length ? `内容过少: ${empty.join(', ')}` : '均有内容',
  )
  check(
    '导航过程中页面没有抛异常 / 没有被踢回登录页',
    crashed.length === 0,
    crashed.length ? crashed.join('; ') : '无异常',
  )

  // ---------- 两个新页面的专门断言 ----------
  console.log('\n— 新页面内容断言 —')
  await cdp.send('Page.navigate', { url: `${APP}/alerts` })
  await cdp.waitFor(`document.readyState === 'complete'`, { label: '/alerts 加载', timeoutMs: 45000 })
  await sleep(1500)
  const alertsText = (await cdp.eval(pageSnapshot)).text || ''
  check(
    '/alerts 渲染的是告警页(出现告警相关文案,而不是占位符)',
    (alertsText.includes('告警') || alertsText.includes('Alerts')) && !alertsText.includes(PLACEHOLDER_TEXT),
    `${alertsText.replace(/\s+/g, ' ').slice(0, 70)}…`,
  )

  await cdp.send('Page.navigate', { url: `${APP}/ai-visibility` })
  await cdp.waitFor(`document.readyState === 'complete'`, { label: '/ai-visibility 加载', timeoutMs: 45000 })
  await sleep(1500)
  const aiSnap = await cdp.eval(pageSnapshot)
  check(
    '/ai-visibility 渲染出真实内容(不是占位符也不是空壳)',
    !aiSnap.text.includes(PLACEHOLDER_TEXT) && aiSnap.text.replace(/\s+/g, '').length >= 200,
    `${aiSnap.text.replace(/\s+/g, ' ').slice(0, 70)}…`,
  )

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log('失败项:')
    for (const f of failed) console.log(`  - ${f.name}${f.detail ? ` · ${f.detail}` : ''}`)
    process.exitCode = 1
  }
  cdp.close()
}

main()
  .catch((e) => {
    console.error(`\n校验脚本异常: ${e instanceof Error ? e.message : e}`)
    process.exitCode = 1
  })
  .finally(() => {
    // 兜底:即使上面的 close 没走到(异常路径),也必须让进程退出
    setTimeout(() => process.exit(process.exitCode ?? 0), 100)
  })
