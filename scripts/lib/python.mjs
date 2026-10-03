/**
 * 跨平台的 Python 解释器探测。
 *
 * 为什么需要单独一个模块:两个校验脚本此前各自写死了 Windows 的 venv 路径
 * (`ai-service/.venv/Scripts/python.exe`),而 CI runner 是 Ubuntu ——
 * 那条路径永远不存在。后果分两种,都很糟:
 *   - verify-crawl-policy.mjs 直接起不来 ai-service(整个校验无从执行);
 *   - verify-secrets.mjs 更隐蔽:找不到解释器就打印"跳过跨语言解密校验"然后 return,
 *     **不产生任何 check、不影响退出码** —— 于是 CI 显示全绿,
 *     而"Node 加密 / Python 解密"这个跨语言契约一次都没被验证过。
 *
 * 探测顺序:
 *   1. 环境变量 PYTHON(显式指定优先,便于特殊环境);
 *   2. 项目 venv(Windows 与 POSIX 两种布局);
 *   3. python3 / python(PATH 里能找到的)。
 * 每个候选项都会真的跑一次 `import sys` 确认可用,避免"文件存在但不是解释器"
 * (例如 venv 目录被删了一半)这种假阳性。
 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

export const AI_SERVICE_DIR = `${ROOT}ai-service`

/** 候选解释器(按优先级) */
export function pythonCandidates() {
  const list = []
  if (process.env.PYTHON) list.push(process.env.PYTHON)
  // 项目 venv:Windows 在 Scripts/,POSIX 在 bin/
  list.push(`${AI_SERVICE_DIR}/.venv/Scripts/python.exe`, `${AI_SERVICE_DIR}/.venv/bin/python`)
  if (process.platform === 'win32') list.push('python', 'py')
  else list.push('python3', 'python')
  return list
}

function works(cmd) {
  try {
    const r = spawnSync(cmd, ['-c', 'import sys'], { encoding: 'utf8', timeout: 20000 })
    return r.status === 0
  } catch {
    return false
  }
}

/**
 * 返回一个可用的 Python 命令;找不到返回 null。
 * 结果做了缓存:校验脚本会在多处调用,没必要反复探测。
 */
let cached
export function resolvePython() {
  if (cached !== undefined) return cached
  for (const cmd of pythonCandidates()) {
    // 绝对路径且文件不存在 → 直接跳过,不必再 spawn 一次
    if ((cmd.includes('/') || cmd.includes('\\')) && !existsSync(cmd)) continue
    if (works(cmd)) {
      cached = cmd
      return cached
    }
  }
  cached = null
  return cached
}

/** 是否运行在 CI 里(用于"缺依赖时必须显式失败,不能静默跳过") */
export function isCI() {
  return Boolean(process.env.CI || process.env.GITHUB_ACTIONS)
}
