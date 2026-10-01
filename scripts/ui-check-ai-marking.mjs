/**
 * 前端「可信度与 AI 合规标记」的浏览器点击验证(CDP)。
 *
 * 覆盖:
 *   文章库  — AI 生成 / 低可信度徽标、只看低可信度筛选、详情里的可信度原因与披露快照、
 *             已发布文章的「重新发布」入口;
 *   设置页  — CMS 发布目标的 AI 披露方式下拉(改一次并回读确认落库);
 *   报告页  — 合规卡片(两个指标 + 原因分布 + 披露分布)且与 PRD 六项指标分开。
 *
 * 前置:Chrome 以 --remote-debugging-port=9222 启动;前端 dev(5600)、BFF(3000) 在跑;
 *       库里至少有一篇低可信度文章(可用 KEEP=1 node scripts/verify-ai-marking.mjs 造)。
 *
 * 用法: node scripts/ui-check-ai-marking.mjs
 */
const APP = process.env.UI_BASE || 'http://localhost:5600'
const CDP = process.env.CDP_BASE || 'http://127.0.0.1:9222'
const EMAIL = process.env.SEOGEO_EMAIL || 'admin@user.com'
const PASSWORD = process.env.SEOGEO_PASSWORD || '12345678'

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
    ws.onmessage = (ev) => {
      let msg
      try {
        msg = JSON.parse(ev.data)
      } catch {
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

  async eval(expression, timeoutMs = 60000) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs)
    if (r.exceptionDetails) {
      throw new Error(`页面脚本异常: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ''}`)
    }
    return r.result.value
  }

  async waitFor(expression, { label, timeoutMs = 60000, intervalMs = 500 } = {}) {
    const deadline = Date.now() + timeoutMs
    let last
    for (;;) {
      try {
        last = await this.eval(expression, 20000)
        if (last) return last
      } catch (e) {
        last = `异常:${e.message}`
      }
      if (Date.now() > deadline) throw new Error(`等待超时(${label ?? expression}): 最后结果 ${JSON.stringify(last)}`)
      await sleep(intervalMs)
    }
  }

  async goto(path) {
    await this.send('Page.navigate', { url: `${APP}${path}` })
    await this.waitFor(`document.readyState === 'complete'`, { label: `加载 ${path}`, timeoutMs: 60000 })
  }
}

const textOf = (needle) => `(document.body.innerText || '').includes(${JSON.stringify(needle)})`

const rowCount = `document.querySelectorAll('tbody tr').length`

const rowsAllLowConfidence = `(() => {
  const rows = [...document.querySelectorAll('tbody tr')].filter((r) => r.innerText.trim().length > 0)
  if (rows.length === 0) return false
  return rows.every((r) => r.innerText.includes('低可信度'))
})()`

const clickRowContaining = (needle) => `(() => {
  const t = ${JSON.stringify(needle)}
  const row = [...document.querySelectorAll('tbody tr')].find((r) => r.innerText.includes(t))
  if (!row) return false
  row.click()
  return true
})()`

const closeDrawer = `(() => {
  const overlay = document.querySelector('div.fixed.inset-0')
  if (!overlay) return false
  overlay.click()
  return true
})()`

/** 在页面上下文里直接查接口(同源 + 带会话 Cookie),用于回读后端真值 */
const fetchJson = (path) => `(async () => {
  const r = await fetch(${JSON.stringify(path)})
  const j = await r.json()
  return JSON.stringify(j && j.data !== undefined ? j.data : j)
})()`

/** 改某个「AI 披露方式」下拉的值(React 需要原生 setter + change 事件) */
const changeDisclosureSelect = (fromValue, toValue) => `(() => {
  const sels = [...document.querySelectorAll('select')].filter((s) =>
    [...s.options].some((o) => o.value === 'jsonld') && [...s.options].some((o) => o.value === 'visible'),
  )
  const el = sels.find((s) => s.value === ${JSON.stringify(fromValue)}) || sels[0]
  if (!el) return false
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
  setter.call(el, ${JSON.stringify(toValue)})
  el.dispatchEvent(new Event('change', { bubbles: true }))
  return true
})()`

async function main() {
  const cdp = await Cdp.attach()
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })

  // ---------- 登录 ----------
  await cdp.goto('/library')
  const onLogin = await cdp.eval(`!!document.querySelector('input[type=email]')`)
  if (onLogin) {
    await cdp.eval(`(() => {
      const set = (sel, v) => {
        const el = document.querySelector(sel)
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
        setter.call(el, v)
        el.dispatchEvent(new Event('input', { bubbles: true }))
      }
      set('input[type=email]', ${JSON.stringify(EMAIL)})
      set('input[type=password]', ${JSON.stringify(PASSWORD)})
      document.querySelector('form').requestSubmit()
      return true
    })()`)
    await cdp.waitFor(`!document.querySelector('input[type=email]')`, { label: '登录完成', timeoutMs: 60000 })
    await cdp.goto('/library')
    check('登录会话建立', true, EMAIL)
  } else {
    check('已有可用会话(Cookie)', true)
  }

  // ---------- 文章库 ----------
  await cdp.waitFor(`document.querySelectorAll('tbody tr').length > 0`, { label: '文章列表', timeoutMs: 60000 })
  // 注意:innerText 依赖布局,页面刚导航完的第一次调用可能拿到空串 —— 必须轮询等待,
  // 单次 eval 会偶发误判(表现为"徽标没渲染",实际是读取太早)
  const aiBadge = await cdp
    .waitFor(textOf('AI 生成'), { label: 'AI 生成徽标', timeoutMs: 20000 })
    .then(() => true)
    .catch(() => false)
  check('文章库列表出现 AI 生成徽标', aiBadge)
  const lowBadge = await cdp
    .waitFor(textOf('低可信度'), { label: '低可信度徽标', timeoutMs: 20000 })
    .then(() => true)
    .catch(() => false)
  check('列表出现低可信度徽标(PRD 8.1 标记落地)', lowBadge)
  check(
    '列表出现「已披露」徽标(披露快照可见)',
    await cdp.eval(textOf('已披露')),
    '已发布的 AI 文章带上披露标记',
  )

  const before = await cdp.eval(rowCount)
  await cdp.eval(`(() => {
    const label = [...document.querySelectorAll('label')].find((l) => l.textContent.includes('只看低可信度'))
    const box = label && label.querySelector('input[type=checkbox]')
    if (!box) return false
    box.click()
    return true
  })()`)
  await sleep(400)
  const after = await cdp.eval(rowCount)
  check(
    '「只看低可信度」筛选生效',
    after >= 1 && after <= before && (await cdp.eval(rowsAllLowConfidence)),
    `筛选前 ${before} 行 → 筛选后 ${after} 行,且每行都带低可信度标记`,
  )

  // ---------- 文章详情 ----------
  // 断言"抽屉展示的就是库里的真值",而不是"库里恰好是 60":
  // 可信度是随生成依据算出来的(素材命中数 / 降级阶段 / 模型回退,再加上人工审核与改写),
  // 把一个魔数写死在 UI 校验里,只要可信度模型的权重或前置脚本的夹具一变,这条就会假红。
  const articlesForDetail = JSON.parse(await cdp.eval(fetchJson('/api/articles?project_id=1')))
  // clickRowContaining 点的是**列表里第一个**含「低可信度」的行,而列表按 id 倒序,
  // 所以这里必须取"id 最大的那条低可信度文章",否则断言的是另一篇文章的分数
  const lowOne = articlesForDetail
    .filter((a) => a.confidence != null && Number(a.confidence) <= 60)
    .sort((a, b) => Number(b.id) - Number(a.id))[0]
  const expectedConfidence = lowOne ? Number(lowOne.confidence) : null

  await cdp.eval(clickRowContaining('低可信度'))
  await cdp.waitFor(textOf('AI 标记与可信度'), { label: '详情抽屉', timeoutMs: 30000 })
  const drawerText = await cdp.eval(`document.querySelector('div.fixed.inset-0').innerText`)
  check('详情面板出现「AI 标记与可信度」区块', drawerText.includes('AI 标记与可信度'))
  check(
    '详情展示可信度分值与低可信度结论',
    !!expectedConfidence &&
      drawerText.includes('低可信度') &&
      new RegExp(`可信度[\\s\\S]{0,80}?${expectedConfidence}`).test(drawerText),
    `接口真值 confidence=${expectedConfidence} · 含「${(drawerText.match(/可信度\(依据是否充分\)/) ?? ['可信度'])[0]}」`,
  )
  const reasonShown = drawerText.includes('素材库没有命中') || drawerText.includes('已请求检索')
  check(
    '详情列出扣分原因(可解释,不是只给一个分数)',
    reasonShown,
    reasonShown ? '含「已请求检索但素材库没有命中,正文在无外部依据的情况下生成(-40)」' : '未找到原因文案',
  )
  check(
    '详情展示已注入的披露方式',
    drawerText.includes('已注入披露') && drawerText.includes('HTML meta'),
    '已注入披露 · HTML meta 标记(机器可读)',
  )
  check(
    '已发布文章提供「重新发布」入口(合规修复路径)',
    await cdp.eval(`[...document.querySelectorAll('button')].some((b) => (b.textContent || '').trim() === '重新发布')`),
  )
  await cdp.eval(closeDrawer)
  await sleep(300)

  // ---------- 设置页:站点披露策略 ----------
  await cdp.goto('/settings')
  await cdp.waitFor(textOf('CMS 发布目标'), { label: '设置页', timeoutMs: 60000 })
  const beforeSites = JSON.parse(await cdp.eval(fetchJson('/api/cms/sites?project_id=1')))
  check('设置页出现 AI 披露方式选择', await cdp.eval(textOf('AI 披露方式')), `${beforeSites.length} 个发布目标`)
  const changed = await cdp.eval(changeDisclosureSelect('visible', 'jsonld'))
  await sleep(1200)
  const afterSites = JSON.parse(await cdp.eval(fetchJson('/api/cms/sites?project_id=1')))
  const target = afterSites.find((s) => s.id === beforeSites.find((b) => b.aiDisclosure === 'visible')?.id)
  check(
    '就地改披露策略 → 立刻落库(不必删站点重建)',
    changed === true && target?.aiDisclosure === 'jsonld',
    `site#${target?.id}: visible → ${target?.aiDisclosure}`,
  )
  // 还原,避免影响后续验证
  await cdp.eval(changeDisclosureSelect('jsonld', 'visible'))
  await sleep(1000)
  const restored = JSON.parse(await cdp.eval(fetchJson('/api/cms/sites?project_id=1')))
  check('改回原值同样生效', restored.find((s) => s.id === target?.id)?.aiDisclosure === 'visible', `site#${target?.id} → visible`)

  // ---------- 报告页:合规与可信度 ----------
  await cdp.goto('/reports')
  await cdp.waitFor(textOf('内容可信度与 AI 合规标记'), { label: '报告页合规卡片', timeoutMs: 60000 })
  const reportText = await cdp.eval(`document.body.innerText`)
  check('报告页出现合规与可信度卡片', reportText.includes('内容可信度与 AI 合规标记'))
  check(
    '卡片包含两个指标(低可信度占比 / 发布披露覆盖率)',
    reportText.includes('低可信度内容占比') && reportText.includes('发布披露覆盖率'),
    '两个指标均渲染',
  )
  check(
    '卡片说明与 PRD 六项指标分开统计',
    reportText.includes('不参与「MVP 达标」判定') && reportText.includes('MVP 成功指标(PRD 2.2)'),
    '两块卡片同时存在且口径说明可见',
  )
  check(
    '原因分布与披露方式分布都渲染',
    reportText.includes('低可信度原因分布') &&
      reportText.includes('发布披露方式分布') &&
      reportText.includes('检索无命中'),
    '含「检索无命中(降级生成)」分组',
  )

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log(`失败项: ${failed.map((f) => f.name).join(' ; ')}`)
    process.exitCode = 1
  }
  cdp.ws.close()
}

main().catch((e) => {
  console.error(`UI 校验异常: ${e.message}`)
  process.exitCode = 1
})
