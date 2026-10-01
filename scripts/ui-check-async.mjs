/**
 * 前端「后台执行」入口的浏览器点击验证(CDP)。
 *
 * 覆盖:内容工作台 → 多模型对比「后台执行」→ 入队即返回 + SSE 进度面板 +
 * 终态产物回填(推荐标记/预览/采用) → GEO 增强「后台执行」→ 进度 + 增强结果回填。
 *
 * 前置:
 *   1. Chrome 以 --remote-debugging-port=9222 启动(脚本只连 CDP,不自己拉起浏览器);
 *   2. 前端 dev(5600)、BFF(3000)、worker、ai-service 都在跑。
 *
 * 用法: node scripts/ui-check-async.mjs
 */
const APP = process.env.UI_BASE || 'http://localhost:5600'
const CDP = process.env.CDP_BASE || 'http://127.0.0.1:9222'
const EMAIL = process.env.SEOGEO_EMAIL || 'admin@user.com'
const PASSWORD = process.env.SEOGEO_PASSWORD || '12345678'
const KEYWORD = process.env.UI_KEYWORD || '生成式引擎优化 GEO 入门'

const results = []
function check(name, ok, detail = '') {
  results.push({ name, ok, detail })
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  → ${detail}` : ''}`)
}

/**
 * 已建立的 CDP 连接。
 *
 * 必须显式关掉:WebSocket 是长活句柄,不关的话 node 的事件循环一直有引用,
 * 脚本跑完也不会退出 —— 而 ci-local 用 spawnSync 调这些 UI 脚本,子进程不退出
 * 整条流水线就停在那里(表现为"最后一个 UI 校验之后没有任何输出,也不结束")。
 */
let cdpRef = null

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
    const r = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise: true, returnByValue: true },
      timeoutMs,
    )
    if (r.exceptionDetails) {
      throw new Error(`页面脚本异常: ${r.exceptionDetails.text} ${r.exceptionDetails.exception?.description ?? ''}`)
    }
    return r.result.value
  }

  /** 轮询直到页面表达式返回真值 */
  async waitFor(expression, { label, timeoutMs = 120000, intervalMs = 800 } = {}) {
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

  /** 关闭 CDP 连接(见文件头 cdpRef 的说明) */
  close() {
    try {
      this.ws.close()
    } catch {
      /* 可能已关闭 */
    }
  }
}

const textOf = (needle) =>
  `(document.body.innerText || '').includes(${JSON.stringify(needle)})`

const clickByText = (text) => `(() => {
  const t = ${JSON.stringify(text)}
  const el = [...document.querySelectorAll('button,a')].find((e) => (e.textContent || '').trim() === t)
  if (!el) return false
  el.click()
  return true
})()`

const checkBoxByLabel = (hint) => `(() => {
  const hint = ${JSON.stringify(hint)}
  const label = [...document.querySelectorAll('label')].find((l) => (l.textContent || '').includes(hint))
  if (!label) return false
  const box = label.querySelector('input[type=checkbox]')
  if (!box) return false
  if (!box.checked) box.click()
  return box.checked
})()`

const setInput = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)})
  if (!el) return false
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(proto, 'value').set
  setter.call(el, ${JSON.stringify(value)})
  el.dispatchEvent(new Event('input', { bubbles: true }))
  return true
})()`

/** 页面里「后台任务 #id」面板快照。取最后一个:页面上可能同时留着上一轮任务的面板 */
const progressPanel = `(() => {
  const all = [...(document.body.innerText || '').matchAll(/后台任务 #(\\d+) · ([^·]*) · (\\d+)%/g)]
  if (!all.length) return null
  const m = all[all.length - 1]
  return { id: Number(m[1]), stage: m[2].trim(), progress: Number(m[3]) }
})()`

/** 按钮文案是否已切换为异步语义(等待 React 重渲染) */
const buttonTextIs = (expected) => `(() => {
  const t = ${JSON.stringify(expected)}
  return [...document.querySelectorAll('button')].some((b) => (b.textContent || '').trim() === t)
})()`

const countButtons = (text) => `(() => {
  const t = ${JSON.stringify(text)}
  return [...document.querySelectorAll('button')].filter((b) => (b.textContent || '').trim() === t).length
})()`

async function main() {
  const cdp = await Cdp.attach()
  cdpRef = cdp
  await cdp.send('Page.enable')
  await cdp.send('Runtime.enable')
  // 视口必须够宽:侧边栏是 hidden md:flex,窄视口下路由入口都点不到
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  })

  await cdp.send('Page.navigate', { url: `${APP}/content` })
  await cdp.waitFor(`document.readyState === 'complete'`, { label: '页面加载', timeoutMs: 60000 })

  // ---------- 登录 ----------
  const needLogin = await cdp.waitFor(
    `!!document.querySelector('input[type=email]') ? true : (${textOf('生成大纲')} ? 'already' : false)`,
    { label: '登录页或工作台', timeoutMs: 60000 },
  )
  if (needLogin !== 'already') {
    await cdp.eval(setInput('input[type=email]', EMAIL))
    await cdp.eval(setInput('input[type=password]', PASSWORD))
    await cdp.eval(`document.querySelector('form').requestSubmit()`)
    await cdp.waitFor(`!document.querySelector('input[type=email]')`, { label: '登录完成', timeoutMs: 60000 })
    check('登录会话建立', true, EMAIL)
    await cdp.send('Page.navigate', { url: `${APP}/content` })
    await cdp.waitFor(`document.readyState === 'complete'`, { label: '工作台加载', timeoutMs: 60000 })
  } else {
    check('已有可用会话(Cookie)', true)
  }
  await cdp.waitFor(`!!document.querySelector('input[placeholder^="目标关键词"]')`, {
    label: '工作台渲染',
    timeoutMs: 60000,
  })

  // ---------- 1. 生成大纲(对比的前置) ----------
  await cdp.eval(setInput('input[placeholder^="目标关键词"]', KEYWORD))
  await sleep(300)
  await cdp.eval(clickByText('生成大纲'))
  await cdp.waitFor(textOf('2.5 多模型对比生成'), { label: '大纲生成完成', timeoutMs: 300000 })
  check('大纲生成完成,对比面板出现', true)

  // ---------- 2. 新增的「后台执行」入口 ----------
  const compareToggle = await cdp.eval(checkBoxByLabel('后台执行(两个模型顺序跑'))
  check('多模型对比卡片出现「后台执行」勾选框并可勾选', compareToggle === true)
  const compareBtnSwitched = await cdp
    .waitFor(buttonTextIs('交给后台对比'), { label: '对比按钮切换', timeoutMs: 15000 })
    .then(() => true)
    .catch(() => false)
  check('勾选后按钮文案切换为异步语义', compareBtnSwitched, compareBtnSwitched ? '交给后台对比' : '未切换')

  // ---------- 3. 异步对比:入队 → 进度 → 回填 ----------
  await cdp.eval(clickByText('交给后台对比'))
  const panel = await cdp.waitFor(progressPanel, { label: '对比进度面板', timeoutMs: 60000 })
  check('点击后立即出现后台任务进度面板(入队即返回)', !!panel && panel.id > 0, JSON.stringify(panel))

  const stages = new Set([panel.stage])
  const seen = []
  const deadline = Date.now() + 420000
  let done = false
  while (Date.now() < deadline) {
    const p = await cdp.eval(progressPanel)
    if (p) {
      stages.add(p.stage)
      if (!seen.length || seen[seen.length - 1].progress !== p.progress) seen.push(p)
    }
    if (await cdp.eval(textOf('结果已回填下方'))) {
      done = true
      break
    }
    if (await cdp.eval(textOf('执行失败,详情见任务中心'))) break
    await sleep(1500)
  }
  check('SSE 进度面板出现阶段推进', stages.size >= 2, `阶段: ${[...stages].join(' → ')}`)
  check('对比任务终态显示「结果已回填下方」', done, done ? `进度采样 ${seen.map((s) => `${s.progress}%`).join(',')}` : '未在超时内完成')

  await cdp.waitFor(countButtons('采用此版本') + ' > 0', { label: '候选结果卡片', timeoutMs: 60000 })
  const candidates = await cdp.eval(countButtons('采用此版本'))
  check('结果卡片渲染出可采用的候选', candidates > 0, `${candidates} 个候选`)
  check('候选带 SEO/GEO 自检分值', await cdp.eval(textOf('词数')), '含 SEO/GEO/词数 三列')

  await cdp.eval(clickByText('预览'))
  const previewLen = await cdp.waitFor(
    `(() => { const f = document.querySelector('iframe[title="对比预览"]'); return f ? (f.getAttribute('srcdoc') || '').length : 0 })()`,
    { label: '对比预览 iframe', timeoutMs: 30000 },
  )
  check('异步产物 html 回填到预览 iframe', previewLen > 0, `${previewLen} 字符 srcDoc`)

  await cdp.eval(clickByText('采用此版本'))
  await cdp.waitFor(textOf('3. 生成结果'), { label: '采用后进入生成结果', timeoutMs: 120000 })
  check('采用该版本后进入「3. 生成结果」', true)

  // ---------- 4. 异步 GEO 增强 ----------
  const geoChecked = await cdp.eval(checkBoxByLabel('后台执行(可关掉页面稍后到任务中心看进度)'))
  check('GEO 卡片出现「后台执行」勾选框并可勾选', geoChecked === true, `勾选状态=${geoChecked}`)
  const geoBtnSwitched = await cdp
    .waitFor(buttonTextIs('交给后台增强'), { label: 'GEO 按钮切换', timeoutMs: 15000 })
    .then(() => true)
    .catch(() => false)
  check('GEO 按钮切换为异步文案', geoBtnSwitched, geoBtnSwitched ? '交给后台增强' : '未切换')
  await cdp.eval(clickByText('交给后台增强'))

  const geoPanel = await cdp.waitFor(progressPanel, { label: 'GEO 进度面板', timeoutMs: 60000 })
  check('GEO 增强入队后出现进度面板', !!geoPanel && geoPanel.id > 0, JSON.stringify(geoPanel))
  const geoStages = new Set([geoPanel.stage])
  const geoDeadline = Date.now() + 300000
  let geoDone = false
  while (Date.now() < geoDeadline) {
    const p = await cdp.eval(progressPanel)
    if (p) geoStages.add(p.stage)
    if (await cdp.eval(textOf('增强结果已回填下方'))) {
      geoDone = true
      break
    }
    await sleep(1500)
  }
  check('GEO 任务终态显示「增强结果已回填下方」', geoDone, `阶段: ${[...geoStages].join(' → ')}`)
  check('GEO 增强结果面板渲染', await cdp.eval(textOf('GEO 结构增强')))

  await cdp.eval(clickByText('预览增强版'))
  const geoPreviewLen = await cdp.waitFor(
    `(() => { const f = document.querySelector('iframe[title="增强版预览"]'); return f ? (f.getAttribute('srcdoc') || '').length : 0 })()`,
    { label: '增强版预览 iframe', timeoutMs: 30000 },
  )
  check('增强后的 html 回填到预览 iframe', geoPreviewLen > 0, `${geoPreviewLen} 字符 srcDoc`)

  const failed = results.filter((r) => !r.ok)
  console.log(`\n通过 ${results.length - failed.length}/${results.length}`)
  if (failed.length) {
    console.log(`失败项: ${failed.map((f) => f.name).join(' ; ')}`)
    process.exitCode = 1
  }
}

main()
  .catch((e) => {
    console.error(`UI 校验异常: ${e.message}`)
    process.exitCode = 1
  })
  .finally(() => {
    // 关掉 CDP 连接并兜底退出:ci-local 是 spawnSync 调用,脚本不退出流水线就卡死
    cdpRef?.close()
    setTimeout(() => process.exit(process.exitCode ?? 0), 100)
  })
