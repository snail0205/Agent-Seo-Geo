"""SERP 采集层 —— 通过自建 SearXNG 拿真实搜索结果(PRD 5.1 采集层 / 7.1 P0)。

抓取放在 Python 侧的理由:`keyword_service.expand()` 必须在本进程内拿到 SERP
结果才能拼 grounding 提示词。判据 —— **用户提交的不可信 URL 由 NestJS 侧抓**
(competitors 的 `common/page-fetch.ts`),**AI 服务要推理的内部基础设施由
Python 侧抓**(`rag_service._fetch_text` 同此)。SearXNG 属于后者。

与 `rag_service._fetch_text` 的关键区别:那里抓取本身就是操作,失败要抛
ApiError;这里的 SERP 是**增强项**,SearXNG 没启动是开发期的常态,所以本模块
对外主入口 `safe_search()` 永不抛异常,失败即安静降级回纯模型路径。
"""

import logging
import re
import threading
import time

import httpx

from . import competitor_service
from .config import settings
from .errors import ApiError

logger = logging.getLogger(__name__)

_HEADERS = {
    "User-Agent": "Mozilla/5.0 (SeoGeo Agent SERP Fetcher/1.0; +https://example.local)",
    "Accept": "application/json",
}

_CJK_RE = re.compile(r"[一-鿿]")
_LATIN_RE = re.compile(r"^[a-z0-9'-]+$")

# provenance 判定用的最短长度。CJK 2-gram(如「跑步」)几乎命中任何中文语料,
# 拿它当「该词有真实 SERP 依据」的证据等于没判,故要求 >=3 字。
_MIN_CJK = 3
# 拉丁词 3 个字符起:seo / sem / api / css 这类本身就是真实查询词,
# 之前卡在 4 会把它们全滤掉 —— 结果是「关键词含 seo」这种最典型的 SERP 依据
# 反而判不出来,标记永远点不亮(2026-09-26 实测:英文种子词 + 中文 SERP 全判 model)。
_MIN_LATIN = 3

_MAX_TERMS = 40

# SearXNG 单次查询只回一页结果(bing 引擎固定 10 条)。分页实测不可用:pageno=2
# 在本机 bing 配置下 5ms 返回 0 条(连网络请求都没发出),也没有 count 参数能放宽
# 单页条数。所以 limit 只是「最多取前 N 条」的截断,不是「要多少给多少」。
_MAX_LIMIT = 10

# 词表是滑动窗口 n-gram,只出现一次的几乎都是跨词边界碎片;要求至少出现
# _MIN_OCCURRENCES 次以砍掉长尾。真正稳定的主题词(如「跑步鞋」)会反复出现。
_MIN_OCCURRENCES = 2

# 熔断器状态。FastAPI 的同步端点跑在线程池里,所以用锁保护;
# open_until 用 monotonic 而非 wall clock,避免系统时间调整导致熔断提前/延后解除。
_breaker: dict = {"failures": 0, "open_until": 0.0, "skipped": 0, "last_error": None}
_breaker_lock = threading.Lock()


def search(*, query: str, limit: int = 10) -> dict:
    """查 SearXNG 并归一化结果。失败抛 ApiError(错误文案区分 403 与连不上)。"""
    q = (query or "").strip()
    if not q:
        raise ApiError("query 不能为空", status_code=400, code="bad_query")
    limit = max(1, min(int(limit), _MAX_LIMIT))
    base = settings.searxng_base_url.rstrip("/")
    params = {"q": q, "format": "json", "safesearch": 0}
    try:
        with httpx.Client(
            timeout=settings.searxng_timeout_seconds,
            headers=_HEADERS,
            follow_redirects=True,
        ) as client:
            resp = client.get(f"{base}/search", params=params)
            if resp.status_code == 403:
                raise ApiError(
                    "SearXNG 拒绝了 JSON 输出:检查 infra/searxng/settings.yml 的 "
                    "search.formats 是否包含 json,改后需重启容器",
                    status_code=502,
                    code="serp_json_disabled",
                )
            resp.raise_for_status()
            payload = resp.json()
    except ApiError:
        raise
    except httpx.ConnectError as e:
        raise ApiError(
            f"SearXNG 不可达({base}):{e}。请先启动: docker compose up -d searxng",
            status_code=502,
            code="serp_unavailable",
        )
    except httpx.TimeoutException as e:
        raise ApiError(f"SearXNG 查询超时({base}):{e}", status_code=504, code="serp_timeout")
    except httpx.HTTPError as e:
        raise ApiError(f"SearXNG 请求失败({base}):{e}", status_code=502, code="serp_request_failed")
    except ValueError as e:
        # resp.json() 解析失败 —— 通常就是 formats 没开、返回了 HTML 页面
        raise ApiError(
            f"SearXNG 返回的不是 JSON:{e}。检查 search.formats 是否包含 json",
            status_code=502,
            code="serp_bad_format",
        )

    raw = payload.get("results") or []
    results: list[dict] = []
    seen: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "").strip()
        if not url or url in seen:
            continue
        seen.add(url)
        results.append({
            "position": len(results) + 1,
            "title": str(item.get("title") or "").strip(),
            "url": url,
            "snippet": str(item.get("content") or "").strip(),
            "engine": str(item.get("engine") or "").strip(),
        })
        if len(results) >= limit:
            break

    suggestions = [s for s in (payload.get("suggestions") or []) if isinstance(s, str)]
    answers = [a for a in (payload.get("answers") or []) if isinstance(a, str)]
    context = {
        "query": q,
        "results": results,
        "suggestions": suggestions[:20],
        "answers": answers[:10],
        "count": len(results),
        "unresponsive": payload.get("unresponsive_engines") or [],
    }
    context["terms"] = extract_terms(context)
    return context


def safe_search(query: str, *, limit: int = 10) -> tuple[dict | None, str, str | None]:
    """永不抛异常的包装,返回 `(context | None, status, message)`。

    status ∈ {'ok','unavailable'};message 仅在 unavailable 时有值,供前端直接展示。
    keyword_service.expand() 用它做增强 —— SearXNG 没开时必须安静降级回纯模型
    路径,绝不能让整个关键词扩展失败。

    带熔断:SearXNG 挂掉时不再"每次都试一次再失败"。实测本机 502 场景下每次扩展要
    白等约 2.8s(端到端 5.7s 里的近一半),而这段时间对结果没有任何贡献。
    """
    now = time.monotonic()
    with _breaker_lock:
        if _breaker["open_until"] > now:
            _breaker["skipped"] += 1
            remain = int(_breaker["open_until"] - now)
            return None, "unavailable", (
                f"SERP 已熔断:连续 {_breaker['failures']} 次失败后暂停调用(剩余 {remain}s),"
                f"本次直接降级为纯模型生成。上次错误:{_breaker['last_error']}"
            )

    try:
        context = search(query=query, limit=limit)
    except ApiError as e:
        _record_failure(e.message)
        logger.warning("SERP 不可用,降级为纯模型生成: %s", e.message)
        return None, "unavailable", e.message
    except Exception as e:  # 兜底:任何意外都不该拖垮关键词扩展
        _record_failure(str(e))
        logger.exception("SERP 调用意外失败,降级为纯模型生成")
        return None, "unavailable", f"SERP 调用意外失败: {e}"

    _record_success()
    return context, "ok", None


def _record_failure(message: str) -> None:
    with _breaker_lock:
        _breaker["failures"] += 1
        _breaker["last_error"] = message
        if _breaker["failures"] >= settings.serp_breaker_failures and _breaker["open_until"] <= time.monotonic():
            _breaker["open_until"] = time.monotonic() + settings.serp_breaker_cooldown_seconds
            logger.warning(
                "SERP 熔断开启:%s 次连续失败,暂停 %.0fs 不再调用 SearXNG",
                _breaker["failures"],
                settings.serp_breaker_cooldown_seconds,
            )


def _record_success() -> None:
    with _breaker_lock:
        if _breaker["failures"] or _breaker["open_until"]:
            logger.info("SERP 恢复:熔断关闭(期间跳过 %s 次调用)", _breaker["skipped"])
        _breaker["failures"] = 0
        _breaker["open_until"] = 0.0
        _breaker["skipped"] = 0
        _breaker["last_error"] = None


def breaker_state() -> dict:
    """熔断状态快照,供 /healthz 与运维排查(PRD 11 可观测性)。"""
    now = time.monotonic()
    with _breaker_lock:
        return {
            "failures": _breaker["failures"],
            "open": _breaker["open_until"] > now,
            "reopen_in_seconds": max(0.0, round(_breaker["open_until"] - now, 1)),
            "skipped_calls": _breaker["skipped"],
            "last_error": _breaker["last_error"],
        }


def extract_terms(context: dict) -> list[str]:
    """从 SERP 结果抽出有界的候选词表,供提示词 grounding 与 provenance 判定共用。

    复用 `competitor_service._tokenize`(拉丁按词、CJK 按 2/3 字滑窗),再按
    `_MIN_CJK` / `_MIN_LATIN` 滤掉过短的块——中文 2 字块噪声太大。
    """
    corpus = _build_corpus(context)
    counts: dict[str, int] = {}
    for tok in competitor_service._tokenize(corpus):
        if not _is_usable_term(tok):
            continue
        counts[tok] = counts.get(tok, 0) + 1
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    return [t for t, c in ranked if c >= _MIN_OCCURRENCES][:_MAX_TERMS]


def ground_keywords(keywords: list[dict], context: dict | None) -> list[dict]:
    """就地给每个关键词打 `source`:'serp'(有真实 SERP 依据)或 'model'(纯模型估算)。

    确定性判定,不信任小模型自报来源。context 为 None(降级)时全部标 model。
    命中的证据词写进 `grounded_terms`,让这个标记可解释(前端/日志能说清凭什么)。
    """
    if not context:
        for k in keywords:
            k["source"] = "model"
            k["grounded_terms"] = []
        return keywords
    terms = context.get("terms") or []
    corpus = _normalize(_build_corpus(context))
    for k in keywords:
        hits = _grounding_terms(str(k.get("keyword") or ""), terms, corpus)
        k["source"] = "serp" if hits else "model"
        k["grounded_terms"] = hits[:3]
    return keywords


def _grounding_terms(keyword: str, terms: list[str], normalized_corpus: str) -> list[str]:
    """返回该关键词命中的 SERP 证据词(空 = 没有依据,判为纯模型估算)。

    证据词必须是"内容词":URL 里带进来的 com / www / https 这类是域名脚手架,
    拿它们当依据等于没依据(实测第一版就把 `com` 当成了证据词,界面会显得很蠢)。
    """
    kw = _normalize(keyword)
    if not kw:
        return []
    hits: list[str] = []
    for t in terms:
        nt = _normalize(t)
        if not _is_usable_term(nt) or _is_noise_term(nt):
            continue
        if nt and nt in kw:
            hits.append(t)
    # 整词命中某条 title/snippet/url(模型可能直接照搬了一个短语)
    if not hits and normalized_corpus and kw in normalized_corpus:
        hits.append(keyword)
    return hits


def _build_corpus(context: dict) -> str:
    """判定语料 = 标题 + 摘要 + URL + 建议词 + 直接答案。

    URL 必须算进来:cn.bing.com 对英文查询经常返回中文页面(按地区),标题摘要
    全是中文,而英文关键词恰恰只在 URL 的 slug 里出现(实测 2026-09-26)。
    漏掉 URL 会让「英文种子词 + 中文 SERP」这种常见组合永远判不出依据。
    """
    parts: list[str] = []
    for r in context.get("results") or []:
        parts.append(f"{r.get('title') or ''} {r.get('snippet') or ''} {r.get('url') or ''}")
    parts.extend(str(s) for s in (context.get("suggestions") or []))
    parts.extend(str(a) for a in (context.get("answers") or []))
    return " ".join(parts)


def _is_usable_term(tok: str) -> bool:
    if not tok:
        return False
    if _CJK_RE.search(tok):
        return len(tok) >= _MIN_CJK
    return len(tok) >= _MIN_LATIN and bool(_LATIN_RE.match(tok))


# 域名/协议脚手架与通用词:出现在 URL 里但没有任何主题信息,不能当"依据"。
# 中文侧同理过滤"什么""如何"这类疑问词骨架。
_NOISE_TERMS = {
    "http", "https", "www", "com", "cn", "org", "net", "io", "co", "html", "htm",
    "php", "index", "item", "page", "blog", "docs", "api", "the", "and", "for",
    "with", "you", "your", "are", "how", "what", "why", "best", "top", "guide",
    "什么", "为什么", "怎么", "如何", "哪些", "可以", "我们", "他们",
}


def _is_noise_term(tok: str) -> bool:
    return tok in _NOISE_TERMS


def _normalize(s: str) -> str:
    """归一化:小写并去掉空白与常见分隔符,使「running shoes」与「run-ning shoes」可比。"""
    return re.sub(r"[\s\-_/・,。、]+", "", (s or "").lower())
