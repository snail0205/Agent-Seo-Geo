/**
 * 出站白名单的**跨语言一致性**抽查(一次性核对工具,不是 CI 用例)。
 *
 * 为什么需要它:两侧的"内网地址"判定各写了一份实现 —— NestJS 用显式网段表
 * (url-guard.ts),Python 用标准库 ipaddress。共享向量表(infra/ssrf-vectors.json)
 * 只能覆盖人手想得到的例子,而网段表最怕的恰恰是"漏了一段没人想到的"
 * (比如 CPython 的 _reserved_networks 里那一串 200::/7、400::/6 …)。
 * 这里用随机采样把两侧判定逐条对撞:同一批地址必须得到同一个结论。
 *
 * 用法:node scripts/ssrf-parity-probe.mjs [每个版本的采样条数,默认 20000]
 * 依赖:ai-service/.venv(或 PYTHON 环境变量)。只读校验,不会改动任何数据。
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { randomInt } from 'node:crypto'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ROOT = fileURLToPath(new URL('../', import.meta.url))
const SAMPLES = Number(process.argv[2] || 20000)

const { isBlockedIp } = require(`${ROOT}nestjs-api/dist/common/url-guard.js`)
const { resolvePython } = await import('./lib/python.mjs')

const py = resolvePython()
if (!py) {
  console.error('找不到 Python 解释器(需要 ai-service/.venv 或 PYTHON 环境变量)')
  process.exitCode = 1
  process.exit()
}

/**
 * 每个"网段"的首尾地址 + 几处边界内外。
 *
 * 必须有这一组:**随机采样撞不到小网段**(实测把 Node 侧的 CGNAT 段整条删掉,
 * 3000 条随机地址依然 0 不一致 —— 纯随机根本没采到 100.64.x.x 几个点)。
 * 显式列出边界,探针才真的在核对那张网段表,而不是在碰运气。
 */
const BOUNDARY_ADDRESSES = [
  // IPv4
  '0.0.0.0', '0.255.255.255', '1.0.0.0',
  '10.0.0.0', '10.255.255.255', '11.0.0.0',
  '100.63.255.255', '100.64.0.0', '100.64.0.1', '100.127.255.255', '100.128.0.0',
  '127.0.0.0', '127.0.0.1', '127.255.255.255', '128.0.0.0',
  '169.254.0.0', '169.254.169.254', '169.255.0.0',
  '172.15.255.255', '172.16.0.0', '172.31.255.255', '172.32.0.0',
  '192.0.0.0', '192.0.0.8', '192.0.0.9', '192.0.0.10', '192.0.0.11', '192.0.0.170', '192.0.0.171', '192.0.0.255',
  '192.0.2.0', '192.0.2.255', '192.0.3.0',
  '192.168.0.0', '192.168.255.255', '192.169.0.0',
  '198.18.0.0', '198.19.255.255', '198.20.0.0',
  '198.51.100.0', '198.51.100.255',
  '203.0.113.0', '203.0.113.255',
  '224.0.0.0', '239.255.255.255', '240.0.0.0', '255.255.255.254', '255.255.255.255',
  '8.8.8.8', '1.1.1.1', '93.184.216.34',
  // IPv6
  '::', '::1', '::2',
  '::ffff:0:0', '::ffff:ffff:ffff', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:8.8.8.8',
  '64:ff9b::', '64:ff9b::ffff:ffff', '64:ff9b:1::', '64:ff9b:1:ffff:ffff:ffff:ffff:ffff',
  '100::', '100::ffff:ffff:ffff:ffff', '101::',
  '200::', '2001::', '2001:1::1', '2001:1::2', '2001:3::', '2001:4:112::', '2001:20::', '2001:30::',
  '2001:1ff:ffff:ffff:ffff:ffff:ffff:ffff', '2001:200::',
  '2001:db8::', '2001:db8:ffff:ffff:ffff:ffff:ffff:ffff', '2001:db9::',
  '2002::', '2002:ffff:ffff:ffff:ffff:ffff:ffff:ffff', '2003::',
  '3fff::', '3fff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', '4000::',
  '400::', '800::', '1000::', '6000::', '8000::', 'a000::', 'c000::', 'e000::', 'f000::', 'f800::', 'fe00::',
  'fc00::', 'fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', 'fe00::1', 'fe80::', 'febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
  'fec0::', 'ff00::', 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff',
  '2001:4860:4860::8888', '2606:4700:4700::1111',
]

/** 随机 IPv4:同时覆盖"全随机"与"贴着网段边界附近"两类 */
function randomV4() {
  if (Math.random() < 0.5) {
    return [randomInt(0, 256), randomInt(0, 256), randomInt(0, 256), randomInt(0, 256)].join('.')
  }
  // 边界附近:前缀取自常见网段,末段随机,专门撞边界
  const prefixes = ['0', '10', '100.64', '100.127', '100.128', '127', '169.254', '172.16', '172.31', '172.32', '192.0.0', '192.0.2', '192.168', '198.18', '198.19', '198.51.100', '203.0.113', '224', '240', '255']
  return `${prefixes[randomInt(0, prefixes.length)]}.${randomInt(0, 256)}.${randomInt(0, 256)}`
}

function randomV6() {
  const groups = []
  for (let i = 0; i < 8; i++) groups.push(randomInt(0, 65536).toString(16))
  if (Math.random() < 0.5) {
    // 边界附近:常见前缀 + 随机尾巴
    const prefixes = ['::', '::1', '::ffff', '64:ff9b', '64:ff9b:1', '100::', '2001', '2001:db8', '2002', '3fff', 'fc00', 'fd12', 'fe80', 'ff02']
    const head = prefixes[randomInt(0, prefixes.length)]
    return `${head}:${groups.slice(0, 2).join(':')}::${groups.slice(2, 4).join(':')}`
  }
  return groups.join(':')
}

const addresses = [
  ...BOUNDARY_ADDRESSES,
  ...new Set(Array.from({ length: SAMPLES }, (_, i) => (i % 2 === 0 ? randomV4() : randomV6()))),
]

const payload = JSON.stringify(addresses)
const script = `
import ipaddress, json, sys
sys.path.insert(0, ${JSON.stringify(`${ROOT}ai-service`)})
from app import crawl_policy as cp
addrs = json.loads(sys.stdin.read())
print(json.dumps([bool(cp._is_blocked_ip(a)) for a in addrs]))
`
const res = spawnSync(py, ['-c', script], { input: payload, encoding: 'utf8', cwd: ROOT })
if (res.status !== 0) {
  console.error(`Python 侧执行失败:${(res.stderr || '').slice(0, 400)}`)
  process.exitCode = 1
  process.exit()
}
const pyVerdicts = JSON.parse(res.stdout.trim().split('\n').pop())
if (!Array.isArray(pyVerdicts) || pyVerdicts.length !== addresses.length) {
  console.error(`Python 侧返回条数不对(${pyVerdicts?.length} vs ${addresses.length}),结果不可信`)
  process.exitCode = 1
  process.exit()
}

let mismatches = 0
let nodeBlockedCount = 0
let pyBlockedCount = 0
const examples = []
for (let i = 0; i < addresses.length; i++) {
  const nodeBlocked = isBlockedIp(addresses[i])
  if (nodeBlocked) nodeBlockedCount++
  if (pyVerdicts[i]) pyBlockedCount++
  if (nodeBlocked !== pyVerdicts[i]) {
    mismatches++
    if (examples.length < 25) examples.push(`${addresses[i]}  Node=${nodeBlocked} Python=${pyVerdicts[i]}`)
  }
}

console.log(`采样 ${addresses.length} 个地址(Node vs Python)`)
// 分布必须两边都打印:如果两侧都返回"全放行",不一致数同样是 0 —— 那种"全绿"
// 是没有意义的,所以这里把判定分布也摆出来,好判断这次对撞是否真的在比对。
console.log(`判定为拒绝:Node ${nodeBlockedCount} 条 · Python ${pyBlockedCount} 条`)
console.log(`不一致 ${mismatches} 条`)
if (mismatches > 0) {
  console.log('不一致样例(前 25 条):')
  for (const line of examples) console.log(`  ${line}`)
  process.exitCode = 1
} else {
  console.log('两侧判定完全一致 ✅')
}
