/**
 * 出站地址白名单(SSRF 防护)。
 *
 * 为什么需要这一层:NestJS 侧所有"把用户给的 URL 拿去请求"的入口 —— 外链检查、
 * 站点审计、竞品分析,以及 CMS 侧的"把图片导入 WordPress 媒体库" —— 都是
 * **用户可控的目标地址**。运行时环境里有 postgres:5432、redis:6379、ollama:11434、
 * 169.254.169.254(云元数据)这类只有内网才到得了的目标,而且它们通常没有 robots.txt:
 * 只靠 robots 判定等于把 SSRF 打通(内网端口扫描 / 读云凭证)。
 *
 * 与此前 Python 侧(ai-service/app/crawl_policy.py)的行为**刻意保持一致**:
 * - 只允许 http/https;
 * - localhost / *.localhost / *.local / *.internal 直接拒绝;
 * - 字面量 IP 直接判定;域名要解析出**全部**地址,任意一条落在内网就拒绝
 *   (域名可能对应多条 A/AAAA,只看第一条会被轮询绕过);
 * - 解析失败按不安全处理(**fail closed**)—— 与 Python 侧同一个口径;
 * - 判定表由 infra/ssrf-vectors.json 两侧共测,随机对撞见 scripts/ssrf-parity-probe.mjs。
 *
 * ⚠️ 与 Python 侧的两处**收紧**(两侧同表,见向量表):
 * 1) CPython 把 100.64.0.0/10(CGNAT)当公网(`_public_network`),而云厂商恰恰用
 *    这段地址暴露内部服务,所以明确列入拒绝段;
 * 2) IPv4 的历史简写形式(`127.1`、`0x7f.1`、整型 `2130706433`)一律拒绝:
 *    CPython 的 `ipaddress` 不认这些写法,它们会掉进 DNS 分支 —— 实测本机
 *    `getaddrinfo("127.1")` 能把测试挂死,而真解析成功就是绕过白名单。
 */
import { lookup } from 'node:dns/promises'

export class UnsafeUrlError extends Error {
  readonly code = 'unsafe_url'
  constructor(message: string) {
    super(message)
    this.name = 'UnsafeUrlError'
  }
}

/**
 * 是否放开内网地址。默认不放开。
 *
 * `CRAWL_ALLOW_PRIVATE_HOSTS` 有两种写法:
 * - `true` / `1` / `yes`:**放开全部内网**。本地手工调试可用,但别在 CI 里用。
 * - 逗号分隔的 `host` 或 `host:port` 白名单(例如 `127.0.0.1:1633,localhost`):
 *   只放开指定的目标。
 *
 * 为什么需要第二种:抓取合规的端到端校验必须让 BFF 去抓 127.0.0.1 上的 mock 站点,
 * 而`true` 会把**整条 SSRF 防线关掉** —— 那样"重定向到 169.254.169.254 会被拦下"
 * 这类断言就只能靠单元测试,端到端永远验不到(ai-service/tests/test_crawl_policy.py
 * 里那句"这条防线没有任何端到端测试能从外部发现它被关掉"说的就是这个坑)。
 * 有了白名单,校验脚本只放开 mock 站点,其余内网目标照样被拒。
 */
export function allowPrivateHosts(host?: string, port?: string): boolean {
  const raw = String(process.env.CRAWL_ALLOW_PRIVATE_HOSTS ?? '').trim().toLowerCase()
  if (!raw) return false
  if (['1', 'true', 'yes', '*'].includes(raw)) return true
  if (!host) return false
  const bare = host.toLowerCase().replace(/^\[|\]$/g, '')
  const withPort = port ? `${bare}:${port}` : null
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((entry) => entry === bare || (withPort !== null && entry === withPort))
}

type Cidr4 = { bytes: [number, number, number, number]; prefix: number }
type Cidr6 = { bytes: number[]; prefix: number }

function v4(net: string, prefix: number): Cidr4 {
  const parts = net.split('.').map(Number)
  return { bytes: [parts[0], parts[1], parts[2], parts[3]], prefix }
}

function v6(net: string, prefix: number): Cidr6 {
  const bytes = parseIpv6(net)
  if (!bytes) throw new Error(`非法 IPv6 网段:${net}`)
  return { bytes, prefix }
}

/**
 * IPv4 拒绝段。
 *
 * 这份清单与 CPython `ipaddress` 在 `is_private ∪ is_loopback ∪ is_link_local ∪
 * is_multicast ∪ is_reserved ∪ is_unspecified` 下的并集等价(两侧由
 * scripts/ssrf-parity-probe.mjs 逐条对撞核对),额外多一条 100.64.0.0/10(CGNAT)。
 * 清单写成显式网段而不是"猜语义"是有意的:私有段是安全边界,必须能一眼读出来。
 */
const V4_BLOCKED: Cidr4[] = [
  v4('0.0.0.0', 8), // 本网络 / 未指定
  v4('10.0.0.0', 8), // 私有
  v4('100.64.0.0', 10), // CGNAT:云厂商的内部服务常用这段
  v4('127.0.0.0', 8), // 环回
  v4('169.254.0.0', 16), // 链路本地,含 169.254.169.254(云元数据)
  v4('172.16.0.0', 12), // 私有
  v4('192.0.0.0', 24), // IETF 协议分配
  v4('192.0.0.170', 31), // NAT64 发现
  v4('192.0.2.0', 24), // TEST-NET-1
  v4('192.168.0.0', 16), // 私有
  v4('198.18.0.0', 15), // 基准测试
  v4('198.51.100.0', 24), // TEST-NET-2
  v4('203.0.113.0', 24), // TEST-NET-3
  v4('224.0.0.0', 4), // 组播
  v4('240.0.0.0', 4), // 保留(含 255.255.255.255)
]

/** CPython 认为这两个地址不属于私有段(192.0.0.9/32、192.0.0.10/32),对齐保留 */
const V4_ALLOWED_EXCEPTIONS: Cidr4[] = [v4('192.0.0.9', 32), v4('192.0.0.10', 32)]

const V6_BLOCKED: Cidr6[] = [
  v6('::', 8), // 保留:覆盖 ::/128 与 ::1(环回)、64:ff9b::/96、::ffff:0:0/96
  v6('64:ff9b:1::', 48), // 本地用途 NAT64
  v6('100::', 64), // 丢弃前缀
  v6('2001::', 23), // 特殊用途(含 Teredo、ORCHID)
  v6('2001:db8::', 32), // 文档用
  v6('2002::', 16), // 6to4
  v6('3fff::', 20), // 文档用
  v6('fc00::', 7), // 唯一本地
  v6('fe80::', 10), // 链路本地
  v6('ff00::', 8), // 组播
  v6('100::', 8), // 以下为 CPython 的 _reserved_networks
  v6('200::', 7),
  v6('400::', 6),
  v6('800::', 5),
  v6('1000::', 4),
  v6('4000::', 3),
  v6('6000::', 3),
  v6('8000::', 3),
  v6('a000::', 3),
  v6('c000::', 3),
  v6('e000::', 4),
  v6('f000::', 5),
  v6('f800::', 6),
  v6('fe00::', 9),
]

/**
 * CPython `_private_networks_exceptions` 的原样拷贝:这几个地址在 2001::/23 里
 * 但**不是**私有(2001:1::1、2001:1::2、2001:3::/32、2001:4:112::/48、
 * 2001:20::/28、2001:30::/28)。
 */
const V6_ALLOWED_EXCEPTIONS: Cidr6[] = [
  v6('2001:1::1', 128),
  v6('2001:1::2', 128),
  v6('2001:3::', 32),
  v6('2001:4:112::', 48),
  v6('2001:20::', 28),
  v6('2001:30::', 28),
]

function inCidr4(bytes: number[], cidr: Cidr4): boolean {
  const full = cidr.prefix >> 3
  const rest = cidr.prefix & 7
  for (let i = 0; i < full; i++) if (bytes[i] !== cidr.bytes[i]) return false
  if (rest === 0) return true
  const mask = (0xff << (8 - rest)) & 0xff
  return (bytes[full] & mask) === (cidr.bytes[full] & mask)
}

function inCidr6(bytes: number[], cidr: Cidr6): boolean {
  const full = cidr.prefix >> 3
  const rest = cidr.prefix & 7
  for (let i = 0; i < full; i++) if (bytes[i] !== cidr.bytes[i]) return false
  if (rest === 0) return true
  const mask = (0xff << (8 - rest)) & 0xff
  return (bytes[full] & mask) === (cidr.bytes[full] & mask)
}

/** 解析 IPv4 字面量(严格四段十进制,不接受 `127.1` 这类简写) */
export function parseIpv4(text: string): number[] | null {
  const parts = text.split('.')
  if (parts.length !== 4) return null
  const bytes: number[] = []
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null
    const n = Number(p)
    if (n > 255) return null
    bytes.push(n)
  }
  return bytes
}

/** 解析 IPv6 字面量(支持 `::`、内嵌 IPv4、`%zone`),失败返回 null */
export function parseIpv6(input: string): number[] | null {
  let text = input.trim()
  const zone = text.indexOf('%')
  if (zone >= 0) text = text.slice(0, zone)
  if (!text.includes(':')) return null

  // 内嵌 IPv4(::ffff:1.2.3.4)→ 先折算成两个 16 位组,后面按纯十六进制处理
  const lastColon = text.lastIndexOf(':')
  if (text.slice(lastColon + 1).includes('.')) {
    const v4bytes = parseIpv4(text.slice(lastColon + 1))
    if (!v4bytes) return null
    const hi = ((v4bytes[0] << 8) | v4bytes[1]).toString(16)
    const lo = ((v4bytes[2] << 8) | v4bytes[3]).toString(16)
    text = `${text.slice(0, lastColon + 1)}${hi}:${lo}`
  }

  const dbl = text.indexOf('::')
  let groups: string[]
  if (dbl >= 0) {
    if (text.indexOf('::', dbl + 1) >= 0) return null
    const head = text.slice(0, dbl).split(':').filter((g) => g !== '')
    const tail = text.slice(dbl + 2).split(':').filter((g) => g !== '')
    const missing = 8 - head.length - tail.length
    if (missing < 1) return null
    groups = [...head, ...Array<string>(missing).fill('0'), ...tail]
  } else {
    groups = text.split(':')
    if (groups.length !== 8) return null
  }

  const bytes: number[] = []
  for (const g of groups) {
    if (!/^[0-9a-fA-F]{1,4}$/.test(g)) return null
    const n = Number.parseInt(g, 16)
    bytes.push((n >> 8) & 0xff, n & 0xff)
  }
  return bytes.length === 16 ? bytes : null
}

/**
 * 判定一个字面量 IP 是否属于内网/保留段。
 *
 * IPv4-mapped IPv6(`::ffff:127.0.0.1`)按**内嵌的 IPv4** 判定 —— 否则
 * `http://[::ffff:127.0.0.1]/` 就是一个绕过口子(实测 CPython 也是这个口径:
 * `::ffff:8.8.8.8` 不算私有,`::ffff:127.0.0.1` 算)。
 */
export function isBlockedIp(address: string): boolean {
  const text = address.trim().replace(/^\[|\]$/g, '')
  const v4bytes = parseIpv4(text)
  if (v4bytes) return isBlockedIpv4(v4bytes)

  const v6bytes = parseIpv6(text)
  if (!v6bytes) return false
  // ::ffff:a.b.c.d
  const mapped = v6bytes.slice(0, 10).every((b) => b === 0) && v6bytes[10] === 0xff && v6bytes[11] === 0xff
  if (mapped) return isBlockedIpv4(v6bytes.slice(12))

  if (V6_ALLOWED_EXCEPTIONS.some((c) => inCidr6(v6bytes, c))) return false
  return V6_BLOCKED.some((c) => inCidr6(v6bytes, c))
}

function isBlockedIpv4(bytes: number[]): boolean {
  if (V4_ALLOWED_EXCEPTIONS.some((c) => inCidr4(bytes, c))) return false
  return V4_BLOCKED.some((c) => inCidr4(bytes, c))
}

/** 本地/内网主机名(不走 DNS 也能判定,且这类名字经常解析不到) */
function isLocalHostname(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  return h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')
}

/**
 * 看起来像"数字形式的地址"而不是域名:全是十进制或 0x 十六进制数字段。
 * 正常域名不可能长这样(`123.com` 里的 `com` 不是数字段),所以这类输入一律
 * 拒绝,不做 DNS —— 见文件头对 IPv4 简写形式的说明。
 */
function looksLikeNumericHost(host: string): boolean {
  return /^(?:0[xX][0-9a-fA-F]+|[0-9]+)(?:\.(?:0[xX][0-9a-fA-F]+|[0-9]+))*$/.test(host)
}

/** 域名解析成全部地址;解析失败抛错(由调用方转成 fail-closed 的拒绝) */
export type HostResolver = (host: string) => Promise<string[]>

const defaultResolver: HostResolver = async (host) => {
  const records = await lookup(host, { all: true, verbatim: true })
  return records.map((r) => r.address)
}

/**
 * 出站白名单校验。通过则返回解析出的地址(便于调用方把"连哪个 IP"也记进日志),
 * 不通过抛 UnsafeUrlError。
 *
 * `resolve` 可注入,测试里用它替换 DNS,避免用例依赖真实域名
 * (ESM 下没法像 Python 那样 monkeypatch 模块属性,所以留这个参数当接缝)。
 */
export async function assertUrlAllowed(url: string, resolve: HostResolver = defaultResolver): Promise<string[]> {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new UnsafeUrlError(`地址格式不合法:${url}`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UnsafeUrlError(`仅允许 http/https 地址:${url}`)
  }
  // WHATWG URL 会把 hostname 规范化(127.1 → 127.0.0.1、[::ffff:1.2.3.4] → [::ffff:102:304]),
  // 所以下面拿到的已经是标准写法;IPv6 带方括号,统一去掉再判定。
  const host = parsed.hostname.replace(/^\[|\]$/g, '')
  if (!host) throw new UnsafeUrlError(`地址缺少主机名:${url}`)

  // 内网是否放开按**目标主机**判定:CRAWL_ALLOW_PRIVATE_HOSTS 可以只写 mock 站点的
  // host:port,这样端到端校验无需把整条防线关掉。
  const privateAllowed = allowPrivateHosts(host, parsed.port || undefined)

  if (isLocalHostname(host) && !privateAllowed) {
    throw new UnsafeUrlError(`拒绝访问本机/内网主机名:${host}`)
  }

  // 字面量 IP:直接判定,不做 DNS
  const literal = parseIpv4(host) ? host : parseIpv6(host) ? host : null
  if (literal) {
    if (isBlockedIp(literal) && !privateAllowed) {
      throw new UnsafeUrlError(`拒绝访问内网/本机地址:${host}`)
    }
    return [host]
  }
  if (looksLikeNumericHost(host) && !privateAllowed) {
    throw new UnsafeUrlError(`拒绝可疑的数字形式地址:${host}(IPv4 简写/整型形式一律拒绝,请用标准四段写法)`)
  }

  let addresses: string[]
  try {
    addresses = await resolve(host)
  } catch (e) {
    // 解析不了就拒绝(fail closed):与 Python 侧同一口径 —— 宁可报"地址不可用",
    // 也不要放过一个"解析在别的时刻可能指向内网"的地址
    throw new UnsafeUrlError(`无法解析主机名 ${host}:${e instanceof Error ? e.message : String(e)}`)
  }
  if (addresses.length === 0) throw new UnsafeUrlError(`主机名 ${host} 没有解析到任何地址`)
  for (const address of addresses) {
    if (isBlockedIp(address) && !privateAllowed) {
      throw new UnsafeUrlError(`${host} 解析到内网地址 ${address},已拒绝`)
    }
  }
  return addresses
}
