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


def _allow_private_hosts(host: str | None = None, port: int | None = None) -> bool:
    """是否放开内网地址。默认 **False(拒绝内网)**。

    为什么默认拒绝:/rag/index 收的是用户给的 URL,而运行时环境里有
    postgres:5432、ollama:11434、169.254.169.254(云元数据)这类只有内网才
    到得了的目标,且它们通常没有 robots.txt —— 只靠 robots 放行等于把 SSRF 打通。

    `CRAWL_ALLOW_PRIVATE_HOSTS` 有两种写法(与 NestJS 侧 url-guard.ts 同一口径):
    - `true` / `1` / `yes`:放开全部内网;
    - 逗号分隔的 `host` 或 `host:port` 白名单:只放开指定的目标。

    第二种是给校验用的:端到端校验必须抓 127.0.0.1 上的 mock 站点,而 `true`
    会把**整条防线关掉** —— 那样"重定向到内网会被拦下"就只能靠单元测试,
    端到端永远验不到。写白名单后只放开 mock 站点,其余内网目标照样被拒。
    """
    raw = str(getattr(settings, "crawl_allow_private_hosts", "") or "").strip().lower()
    if not raw or raw == "false":
        return False
    if raw in ("1", "true", "yes", "*"):
        return True
    if not host:
        return False
    bare = host.strip().strip("[]").lower()
    with_port = f"{bare}:{port}" if port else None
    return any(
        entry in (bare, with_port) for entry in (e.strip() for e in raw.split(",")) if entry
    )


# CGNAT(100.64.0.0/10)必须单独列:CPython 的 `ipaddress` 把它归到 `_public_network`
# (`is_private` 为 False),于是一个「解析到 100.64.x.x」的域名会被放行 —— 但云厂商
# (AWS/GCP 及各家托管服务)恰恰用这段地址暴露内部服务,放行等于留了 SSRF 口子。
# NestJS 侧(nestjs-api/src/common/url-guard.ts)列出的拒绝段与本段一致,
# 两侧由 infra/ssrf-vectors.json 共测。
_EXTRA_BLOCKED_V4 = [ipaddress.ip_network("100.64.0.0/10")]


def _is_blocked_ip(raw: str) -> bool:
    try:
        addr = ipaddress.ip_address(raw)
    except ValueError:
        return False
    if addr.version == 4 and any(addr in net for net in _EXTRA_BLOCKED_V4):
        # 见 _EXTRA_BLOCKED_V4 的说明:CPython 把 CGNAT 段当成"公网",
        # 而它在云环境里恰恰是用来暴露内部服务的,所以两侧都明确拒绝。
        return True
    return (
        addr.is_private
        or addr.is_loopback
        or addr.is_link_local
        or addr.is_multicast
        or addr.is_reserved
        or addr.is_unspecified
    )


# 全是十进制或 0x 十六进制数字段的写法:IPv4 的历史简写(127.1)、0x 形式(0x7f.1)
# 与整型形式(2130706433)。正常域名不可能长这样("123.com" 里 com 不是数字段),
# 所以这类输入一律按 IP 处理,不做 DNS。
_NUMERIC_HOST = re.compile(r"^(?:0[xX][0-9a-fA-F]+|[0-9]+)(?:\.(?:0[xX][0-9a-fA-F]+|[0-9]+))*$")


def _looks_like_numeric_host(host: str) -> bool:
    return bool(_NUMERIC_HOST.match(host))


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

    # 内网是否放开按**目标主机**判定:白名单写法可以只放开校验用的 mock 站点
    # (127.0.0.1:1633 这类),这样"重定向到内网被拦下"的用例端到端也能验。
    private_allowed = _allow_private_hosts(host, parsed.port)

    lowered = host.lower().rstrip(".")
    if lowered in ("localhost",) or lowered.endswith((".localhost", ".local", ".internal")):
        if not private_allowed:
            raise UnsafeUrlError(f"拒绝访问本机/内网主机名:{host}")

    # 字面量 IP:直接判定,无需解析
    try:
        ipaddress.ip_address(host)
    except ValueError:
        # 解析不了不代表"它是个域名"。IPv4 有一堆历史简写形式(127.1、0x7f.1、
        # 整型 2130706433 都是 127.0.0.1),`ipaddress` 只认严格的四段十进制,
        # 于是这些写法会掉进下面的 DNS 分支:轻则白等一次解析(实测本机
        # `getaddrinfo("127.1")` 直接把测试挂死),重则被系统解析成 127.0.0.1
        # 而绕过白名单。所以:整串都是十进制/0x 数字段的写法一律当 IP 处理并拒绝。
        if _looks_like_numeric_host(host) and not private_allowed:
            raise UnsafeUrlError(
                f"拒绝可疑的数字形式地址:{host}(IPv4 简写/整型形式一律拒绝,请用标准四段写法)"
            )
    else:
        if _is_blocked_ip(host) and not private_allowed:
            raise UnsafeUrlError(f"拒绝访问内网/本机地址:{host}")
        return

    try:
        infos = socket.getaddrinfo(host, parsed.port, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise UnsafeUrlError(f"无法解析主机名 {host}:{exc}") from exc
    for info in infos:
        resolved = info[4][0]
        if _is_blocked_ip(resolved) and not private_allowed:
            raise UnsafeUrlError(f"{host} 解析到内网地址 {resolved},已拒绝")


class RobotsRules:
    """按我们的 UA 解析后的 robots.txt 规则集合。"""

    __slots__ = ("allow", "disallow", "crawl_delay", "request_rate", "sitemaps")

    def __init__(
        self,
        allow: list[str],
        disallow: list[str],
        crawl_delay: float | None,
        request_rate: float | None = None,
        sitemaps: list[str] | None = None,
    ) -> None:
        self.allow = allow
        self.disallow = disallow
        self.crawl_delay = crawl_delay
        # Request-rate(秒/次)与 crawl_delay 同单位,便于取更严格的那个
        self.request_rate = request_rate
        # Sitemap 是**全局**指令(RFC 9309):描述站点而不是某个爬虫的规则,
        # 所以不做组过滤,凡出现就收集(与 NestJS 侧、Google/Bing 口径一致)
        self.sitemaps = sitemaps or []

    @property
    def effective_delay(self) -> float | None:
        """Crawl-delay 与 Request-rate 里更严格(更大)的那个。"""
        values = [v for v in (self.crawl_delay, self.request_rate) if v is not None]
        return max(values) if values else None


def parse_request_rate(text: str) -> float | None:
    """`Request-rate: <次数>/<秒数>`(Yandex 的非标准扩展)→ 每次之间的秒数。

    语义是"每 N 秒最多 M 次",换算成间隔 = 秒数/次数(于是 2/10 与 1/5 等价)。
    非法值一律**忽略**而不是当 0:分母写 0 时前者会让限速失效、后者会直接除零。
    """
    best: float | None = None
    for raw_line in text.splitlines():
        line = raw_line.split("#")[0].strip()
        if ":" not in line:
            continue
        field, _, value = line.partition(":")
        if field.strip().lower() != "request-rate":
            continue
        match = re.match(r"^(\d+)\s*/\s*(\d+)$", value.strip())
        if not match:
            continue
        requests = int(match.group(1))
        seconds = int(match.group(2))
        if requests <= 0 or seconds <= 0:
            continue
        best = max(best or 0.0, seconds / requests)
    return best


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
    """取匹配我们 UA 的组(非 `*` 优先),合并其 Allow/Disallow/Crawl-delay。

    `Sitemap`(全局指令)与 `Request-rate`(非标准但常见)也一并解析出来:
    前者给站内审计做 URL 发现,后者参与限速(取更严格的那个)。
    """
    ua_lower = ua.lower()
    groups: list[dict] = []
    current: dict | None = None
    sitemaps: list[str] = []

    for raw_line in text.splitlines():
        line = raw_line.split("#")[0].strip()
        if not line or ":" not in line:
            continue
        field, _, value = line.partition(":")
        field = field.strip().lower()
        value = value.strip()

        if field == "sitemap":
            # 只收绝对地址:相对地址没有站点上下文可拼,猜一个只会抓错地方
            if re.match(r"^https?://", value, re.IGNORECASE) and value not in sitemaps:
                sitemaps.append(value)
            continue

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
    return RobotsRules(
        allow,
        disallow,
        max(delays) if delays else None,
        request_rate=parse_request_rate(text),
        sitemaps=sitemaps,
    )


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
        # robots.txt 也要过出站白名单:`_load` 用的是裸 httpx,少了这一步,
        # check_allowed("http://169.254.169.254/…") 会**先去连一次内网**再谈别的
        # (后面的 get() 虽然会拒,但那次连接已经发出去了 —— 盲 SSRF,
        # 能探测内网端口是否开放)。直接被拒时视为"没有规则",由调用方明确报"地址不被允许"。
        try:
            assert_url_allowed(origin)
        except UnsafeUrlError as exc:
            import logging

            logging.getLogger(__name__).warning("跳过 %s/robots.txt:%s", origin, exc)
            with self._lock:
                self._entries[origin] = (None, time.monotonic() + 60.0)
            return None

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
    """返回 (是否允许, 依据说明, 限速间隔秒)。非 http(s) 一律放行(不适用)。

    第三个值是 Crawl-delay 与 Request-rate 里**更严格**的那个:两者都是站点的
    限速意愿,取宽松的那个等于无视其中一条。
    """
    if not _robots_enabled():
        return True, "robots 校验已关闭", None
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return True, "非 http(s) 地址,跳过 robots 校验", None
    origin = f"{parsed.scheme}://{parsed.netloc}"
    # 地址白名单先行:内网/本机目标当场拒绝,连 robots.txt 都不去取(否则就是一次盲 SSRF)
    try:
        assert_url_allowed(url)
    except UnsafeUrlError as exc:
        return False, str(exc), None
    rules = _robots.get(origin)
    if rules is None:
        return True, f"未取到 {origin}/robots.txt(视作无规则)", None
    target = parsed.path or "/"
    if parsed.query:
        target = f"{target}?{parsed.query}"
    if robots_allows_path(target, rules):
        return True, f"robots.txt 允许({origin})", rules.effective_delay
    return (
        False,
        f"robots.txt 不允许抓取该路径({origin}{target});"
        "如有需要请改用其它途径或明确授权的接口获取内容",
        rules.effective_delay,
    )


def declared_sitemaps(url: str) -> list[str]:
    """站点在 robots.txt 里声明的 Sitemap 地址(绝对地址)。

    站内审计用它做 URL 发现:站点几百个页面靠人工一条条贴 URL 不现实,
    而 robots 里的 Sitemap 正是站点自己给出的页面清单。
    """
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return []
    try:
        assert_url_allowed(url)
    except UnsafeUrlError:
        # 内网/本机目标连 robots.txt 都不取(盲 SSRF),自然也没有 sitemap 可发现
        return []
    rules = _robots.get(f"{parsed.scheme}://{parsed.netloc}")
    return list(rules.sitemaps) if rules else []


# ---------- 跨进程限速(Redis 令牌槽) ----------
#
# 进程内限速只能管住自己:多实例/多 worker 同时抓同一站点时,每个进程都以为
# "间隔够了",合起来照样能把对方打疼。这里用与 NestJS 侧**完全相同**的键与语义
# 抢一个按 origin 命名的槽位(`SET seogeo:crawl:slot:<origin> 1 NX PX <interval>`),
# 于是 Python(RAG 入库抓取)与 NestJS(外链/审计/媒体导入)共享同一条节奏 ——
# 这正是"两侧规则必须一致"里最后一块没打通的地方。
#
# Redis 不可用时安静降级为进程内限速:抓取本身不能被可观测性组件拖垮。
_redis_client = None
_redis_tried = False
_redis_warned = False
_redis_lock = threading.Lock()


def _rate_redis():
    """跨进程限速用的 Redis 连接;不可用返回 None(调用方按进程内限速处理)。"""
    global _redis_client, _redis_tried, _redis_warned
    if not getattr(settings, "crawl_distributed_limit", True):
        return None
    # 双检锁:两个线程同时首次抓取时只建一条连接
    with _redis_lock:
        if _redis_tried:
            return _redis_client
        _redis_tried = True
        try:
            import redis  # 延迟导入:没装 redis 包也不该让整个抓取流程起不来

            _redis_client = redis.Redis.from_url(
                getattr(settings, "redis_url", "redis://localhost:6379"),
                # 强制 RESP2:**这行是踩出来的**。redis-py 5+ 默认先用 RESP3 的
                # HELLO 握手,而本机与不少存量环境跑的是老版本 Redis(实测本机是
                # Redis 3.0.504 —— 微软那个 Windows 移植版),它会回
                # `unknown command 'HELLO'`,于是连接当场被判为不可用、静默降级成
                # 进程内限速(日志里只有一句 warning,功能看起来"装了但没用")。
                # 我们只用 SET NX PX 与 PTTL 两条命令,RESP2 完全够;Node 侧 ioredis
                # 默认也是 RESP2,两侧因此对得上。
                protocol=2,
                socket_timeout=2.0,
                socket_connect_timeout=2.0,
            )
            _redis_client.ping()
        except Exception as exc:  # noqa: BLE001 —— 降级,不阻断抓取
            _redis_client = None
            if not _redis_warned:
                _redis_warned = True
                import logging

                logging.getLogger(__name__).warning(
                    "跨进程限速用 Redis 不可用,退化为进程内限速:%s", exc
                )
        return _redis_client


def _await_distributed_slot(origin: str, interval_seconds: float) -> None:
    global _redis_warned
    client = _rate_redis()
    if client is None:
        return
    interval_ms = max(1, int(interval_seconds * 1000))
    key = f"seogeo:crawl:slot:{origin}"
    # 上限:最多等两个间隔,避免 Redis 抖动时把抓取永久挂住
    deadline = time.monotonic() + max(interval_seconds * 2, 5.0)
    while True:
        try:
            if client.set(key, "1", px=interval_ms, nx=True):
                return
            ttl = client.pttl(key)
            # 分片睡眠:一次睡满 TTL 会在槽位提前释放时白等
            wait_ms = min(ttl, 200) if isinstance(ttl, int) and ttl > 0 else 50
            if time.monotonic() + wait_ms / 1000.0 > deadline:
                if not _redis_warned:
                    _redis_warned = True
                    import logging

                    logging.getLogger(__name__).warning(
                        "跨进程限速等待超时(%s),本次直接放行以免卡住抓取", origin
                    )
                return
            time.sleep(wait_ms / 1000.0)
        except Exception as exc:  # noqa: BLE001
            if not _redis_warned:
                _redis_warned = True
                import logging

                logging.getLogger(__name__).warning("跨进程限速命令失败,退化为进程内限速:%s", exc)
            return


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
    # 先过进程内、再过跨进程:与 NestJS 侧同序(先本地排队,再去抢共享槽位)
    _await_distributed_slot(origin, interval)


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
