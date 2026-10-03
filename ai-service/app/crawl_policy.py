"""抓取合规(PRD 11 合规:「抓取需遵守站点规则与公开接口限制」)。

抓取发生在两侧:RAG 入库、SERP 兜底抓取在 Python,站内审计/竞品在 NestJS。
两边各有一份实现,**规则必须一致**(NestJS 侧见 nestjs-api/src/common/crawl-policy.ts):
- robots.txt 按 UA 解析 Allow/Disallow/Crawl-delay,按 origin 缓存;
- 同源请求串行 + 最小间隔(Crawl-delay 更大时以它为准);
- UA 带上项目名与仓库地址。

判定规则按 RFC 9309 的常用子集:取匹配我们 UA 的组(或 `*`),多个组时取更具体的;
路径取最长匹配,Allow 与 Disallow 等长时 Allow 胜。
"""

import ipaddress
import re
import socket
import threading
import time
from urllib.parse import urljoin, urlparse

import httpx

from .config import settings

_UA_DEFAULT = "SeoGeo-Agent/1.0 (+https://github.com/snail0205/Agent-Seo-Geo; content research and site audit)"

_ua_warned = False


def user_agent() -> str:
    """抓取用的 UA。

    **必须是 ASCII**:HTTP 头不是 UTF-8 字符串,带中文会直接抛错 —— 实测 httpx 报
    `UnicodeEncodeError: 'ascii' codec can't encode characters`(Node 侧同理),
    而且是在每次抓取时抛,表现为"所有页面都抓不下来"。环境变量里配了非 ASCII
    就过滤掉并告警一次。
    """
    global _ua_warned
    raw = (getattr(settings, "crawl_user_agent", None) or _UA_DEFAULT).strip()
    ascii_only = raw.encode("ascii", "ignore").decode("ascii").strip()
    if ascii_only != raw and not _ua_warned:
        _ua_warned = True
        import logging

        logging.getLogger(__name__).warning(
            "CRAWL_USER_AGENT 含非 ASCII 字符,已过滤为 %r(HTTP 头只能是 ASCII)", ascii_only
        )
    return ascii_only or _UA_DEFAULT


def _robots_enabled() -> bool:
    return bool(getattr(settings, "crawl_robots_enabled", True))


def _min_interval_seconds() -> float:
    return float(getattr(settings, "crawl_min_interval_ms", 1000)) / 1000.0


def _robots_ttl_seconds() -> float:
    return float(getattr(settings, "crawl_robots_ttl_ms", 3600_000)) / 1000.0


def _robots_on_error() -> str:
    """robots.txt 取不到(5xx/网络异常)时的策略。默认放行:这是内容工具,
    对方 robots 临时 5xx 就把用户的正常抓取全挡住并不合理;设 deny 可更严格。"""
    return "deny" if getattr(settings, "crawl_robots_on_error", "allow") == "deny" else "allow"


class CrawlDeniedError(Exception):
    """被站点规则(robots.txt)拒绝。调用方据此给出可读原因。"""


class UnsafeUrlError(Exception):
    """目标地址指向内网/本机(SSRF)或不是 http(s)。调用方据此给出可读原因。"""


def _allow_private_hosts() -> bool:
    """是否放开内网地址。

    默认 **False(拒绝内网)**:/rag/index 收的是用户给的 URL,而运行时环境里
    有 postgres:5432、ollama:11434、169.254.169.254(云元数据)这类只有内网才
    到得了的目标,且它们通常没有 robots.txt —— 只靠 robots 放行等于把 SSRF 打通。

    本地/CI 的合规校验**故意**用 127.0.0.1 上的 mock 站点(见
    scripts/verify-crawl-policy.mjs 与 verify-queue-concurrency.mjs),
    所以给一个显式开关而不是放宽默认值:需要时必须自己写
    CRAWL_ALLOW_PRIVATE_HOSTS=true,生产不该出现这个变量。
    """
    return str(getattr(settings, "crawl_allow_private_hosts", False)).lower() in ("1", "true", "yes")


def _is_blocked_ip(raw: str) -> bool:
    try:
        addr = ipaddress.ip_address(raw)
    except ValueError:
        return False
    return (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    )


def assert_url_allowed(url: str) -> None:
    """出站白名单:只允许 http(s),且解析后的**每一个**地址都不能是内网/本机。

    为什么必须解析 DNS 而不是只看字面量:攻击者写 http://evil.tld/ 而把
    evil.tld 解析到 127.0.0.1,只查字符串是查不出来的。域名可能对应多条 A/AAAA,
    任意一条落在内网就拒绝(否则轮询到那条就绕过了)。
    """
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise UnsafeUrlError(f"仅允许 http/https 地址:{url}")
    host = parsed.hostname
    if not host:
        raise UnsafeUrlError(f"地址缺少主机名:{url}")

    lowered = host.lower().rstrip(".")
    if lowered in ("localhost",) or lowered.endswith((".localhost", ".local", ".internal")):
        if not _allow_private_hosts():
            raise UnsafeUrlError(f"拒绝访问本机/内网主机名:{host}")

    # 字面量 IP:直接判定,无需解析
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        if _is_blocked_ip(host) and not _allow_private_hosts():
            raise UnsafeUrlError(f"拒绝访问内网/本机地址:{host}")
        return

    try:
        infos = socket.getaddrinfo(host, parsed.port, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise UnsafeUrlError(f"无法解析主机名 {host}:{exc}") from exc
    for info in infos:
        resolved = info[4][0]
        if _is_blocked_ip(resolved) and not _allow_private_hosts():
            raise UnsafeUrlError(f"{host} 解析到内网地址 {resolved},已拒绝")


class RobotsRules:
    """按我们的 UA 解析后的 robots.txt 规则集合。"""

    __slots__ = ("allow", "disallow", "crawl_delay")

    def __init__(self, allow: list[str], disallow: list[str], crawl_delay: float | None) -> None:
        self.allow = allow
        self.disallow = disallow
        self.crawl_delay = crawl_delay


def rule_matches_path(path: str, rule: str) -> bool:
    """规则匹配(RFC 9309):`*` 匹配任意字符序列,结尾 `$` 锚定路径末尾,否则前缀匹配。

    之前只做前缀匹配,于是 `Disallow: /*.pdf$` 这类规则被当成字面量前缀 ——
    **偏宽松**(该禁的没禁)。标准库 urllib.robotparser 同样不支持通配,所以这里
    自己实现,并与 NestJS 侧(nestjs-api/src/common/crawl-policy.ts)保持同一套语义。
    """
    if not rule:
        return False
    anchored = rule.endswith("$")
    pattern = rule[:-1] if anchored else rule
    regex = "^" + re.escape(pattern).replace(r"\*", ".*") + ("$" if anchored else "")
    return re.match(regex, path) is not None


def _pattern_length(rule: str) -> int:
    return len(rule[:-1] if rule.endswith("$") else rule)


def robots_allows_path(path: str, rules: RobotsRules) -> bool:
    """路径是否允许:最长匹配优先,Allow 与 Disallow 等长时 Allow 胜。"""
    target = path or "/"
    disallow_hits = [_pattern_length(r) for r in rules.disallow if rule_matches_path(target, r)]
    allow_hits = [_pattern_length(r) for r in rules.allow if rule_matches_path(target, r)]
    best_disallow = max(disallow_hits, default=-1)
    best_allow = max(allow_hits, default=-1)
    if best_disallow < 0:
        return True
    return best_allow >= best_disallow


def parse_robots(text: str, ua: str) -> RobotsRules:
    """取匹配我们 UA 的组(非 `*` 优先),合并其 Allow/Disallow/Crawl-delay。"""
    ua_lower = ua.lower()
    groups: list[dict] = []
    current: dict | None = None

    for raw_line in text.splitlines():
        line = raw_line.split("#")[0].strip()
        if not line or ":" not in line:
            continue
        field, _, value = line.partition(":")
        field = field.strip().lower()
        value = value.strip()

        if field == "user-agent":
            # 连续多个 User-agent 属同一组;当前组已有规则则另起一组
            if current is not None and (current["allow"] or current["disallow"] or current["delay"] is not None):
                current = None
            if current is None:
                current = {"agents": [], "allow": [], "disallow": [], "delay": None}
                groups.append(current)
            current["agents"].append(value.lower())
            continue
        if current is None:
            continue
        if field == "allow":
            current["allow"].append(value)
        elif field == "disallow":
            current["disallow"].append(value)
        elif field == "crawl-delay":
            try:
                seconds = float(value)
            except ValueError:
                continue
            if seconds >= 0:
                current["delay"] = seconds

    def matches(agents: list[str]) -> bool:
        return any(a == "*" or (a and a in ua_lower) for a in agents)

    specific = [g for g in groups if matches(g["agents"]) and all(a != "*" for a in g["agents"])]
    wildcard = [g for g in groups if matches(g["agents"]) and any(a == "*" for a in g["agents"])]
    chosen = specific or wildcard

    allow = [r for g in chosen for r in g["allow"]]
    disallow = [r for g in chosen for r in g["disallow"]]
    delays = [g["delay"] for g in chosen if g["delay"] is not None]
    return RobotsRules(allow, disallow, max(delays) if delays else None)


class _RobotsCache:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: dict[str, tuple[RobotsRules | None, float]] = {}

    def get(self, origin: str) -> RobotsRules | None:
        with self._lock:
            entry = self._entries.get(origin)
            if entry and entry[1] > time.monotonic():
                return entry[0]
        return self._load(origin)

    def _load(self, origin: str) -> RobotsRules | None:
        url = urljoin(origin, "/robots.txt")
        rules: RobotsRules | None = None
        try:
            with httpx.Client(timeout=10.0, headers={"User-Agent": user_agent()}, follow_redirects=True) as client:
                resp = client.get(url)
            if 200 <= resp.status_code < 300:
                rules = parse_robots(resp.text, user_agent())
            elif resp.status_code >= 500 and _robots_on_error() == "deny":
                rules = RobotsRules([], ["/"], None)
        except Exception:  # noqa: BLE001 —— robots 取不到不能把整个抓取流程炸掉
            if _robots_on_error() == "deny":
                rules = RobotsRules([], ["/"], None)

        ttl = _robots_ttl_seconds() if rules is not None else min(_robots_ttl_seconds(), 60.0)
        with self._lock:
            self._entries[origin] = (rules, time.monotonic() + ttl)
        return rules

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


_robots = _RobotsCache()
_last_request: dict[str, float] = {}
_request_lock = threading.Lock()
_origin_locks: dict[str, threading.Lock] = {}


def _origin_lock(origin: str) -> threading.Lock:
    with _request_lock:
        lock = _origin_locks.get(origin)
        if lock is None:
            lock = threading.Lock()
            _origin_locks[origin] = lock
        return lock


def check_allowed(url: str) -> tuple[bool, str, float | None]:
    """返回 (是否允许, 依据说明, Crawl-delay 秒)。非 http(s) 一律放行(不适用)。"""
    if not _robots_enabled():
        return True, "robots 校验已关闭", None
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return True, "非 http(s) 地址,跳过 robots 校验", None
    origin = f"{parsed.scheme}://{parsed.netloc}"
    rules = _robots.get(origin)
    if rules is None:
        return True, f"未取到 {origin}/robots.txt(视作无规则)", None
    target = parsed.path or "/"
    if parsed.query:
        target = f"{target}?{parsed.query}"
    if robots_allows_path(target, rules):
        return True, f"robots.txt 允许({origin})", rules.crawl_delay
    return (
        False,
        f"robots.txt 不允许抓取该路径({origin}{target});"
        "如有需要请改用其它途径或明确授权的接口获取内容",
        rules.crawl_delay,
    )


def _await_slot(url: str, crawl_delay: float | None) -> None:
    parsed = urlparse(url)
    origin = f"{parsed.scheme}://{parsed.netloc}"
    interval = max(_min_interval_seconds(), crawl_delay or 0.0)
    with _origin_lock(origin):
        now = time.monotonic()
        last = _last_request.get(origin)
        if last is not None:
            wait = interval - (now - last)
            if wait > 0:
                time.sleep(wait)
        _last_request[origin] = time.monotonic()


def get(url: str, *, timeout: float = 20.0, max_redirects: int = 5) -> str:
    """带合规检查的 GET:地址白名单 → robots 校验 → 同源限速 → 带 UA 请求。

    被站点规则拒绝抛 CrawlDeniedError,被地址白名单拒绝抛 UnsafeUrlError。

    重定向**手动逐跳处理**:httpx 的 follow_redirects 会直接跳到最终地址,
    等于给了一个「先给一个公网域名、再 302 到 169.254.169.254」的绕过口子。
    每一跳都要重新过白名单(也要重新过 robots 与限速)。
    """
    current = url
    for _ in range(max_redirects + 1):
        assert_url_allowed(current)
        allowed, reason, crawl_delay = check_allowed(current)
        if not allowed:
            raise CrawlDeniedError(reason)
        _await_slot(current, crawl_delay)
        with httpx.Client(
            timeout=timeout, headers={"User-Agent": user_agent()}, follow_redirects=False
        ) as client:
            resp = client.get(current)
        if resp.is_redirect:
            location = resp.headers.get("location")
            if not location:
                raise CrawlDeniedError(f"重定向缺少 Location 头:{current}")
            current = urljoin(current, location)
            continue
        resp.raise_for_status()
        return resp.text
    raise CrawlDeniedError(f"重定向次数超过 {max_redirects} 次,已放弃:{url}")


def clear_cache() -> None:
    _robots.clear()
    with _request_lock:
        _last_request.clear()
