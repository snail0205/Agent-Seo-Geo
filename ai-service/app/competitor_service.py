"""竞品分析（PRD 5.1 采集层：竞品页面抓取与结构提取）。

抓取由 NestJS 侧完成，这里只做两件事：
1. analyze_page —— 纯规则提取页面结构指标（词数/标题层级/meta/媒体/结构化数据/
   内链外链/关键词频次），SEO 与 GEO 分直接复用 audit_service，保证与 /audit 口径一致。
2. gap_analysis —— 把自己页面与竞品页面做确定性指标对比，再让模型给出内容缺口与
   可补充的小节；模型失败时降级返回确定性部分，不影响对比结果。
"""
import json
import logging
import re
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup

from . import model_router
from .audit_service import _CJK_RE, _word_count, audit_html
from .content_service import _extract_json
from .errors import ApiError, ModelNotFoundError, ModelUnavailableError

logger = logging.getLogger(__name__)

# 关键词提取用的停用词(中英混排场景下的高频虚词)
_STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "you", "your", "are", "our",
    "from", "have", "has", "was", "were", "will", "can", "not", "but", "all",
    "any", "how", "what", "why", "when", "who", "which", "into", "out", "about",
    "more", "most", "other", "than", "then", "them", "they", "there", "here",
    "was", "one", "two", "get", "use", "using", "used", "its", "it's", "their",
    "也可以", "以及", "我们", "你们", "他们", "可以", "如果", "因为", "所以",
    "这个", "那个", "什么", "如何", "怎么", "就是", "还是", "但是", "不过",
    "而且", "或者", "已经", "需要", "进行", "对于", "通过", "更加", "非常",
}

_MAX_HEADINGS = 40
_MAX_KEYWORDS = 12


def _tokenize(text: str) -> list[str]:
    """粗分词:拉丁词按字母串,CJK 按 2-4 字滑窗,用于粗略关键词频次统计。"""
    tokens: list[str] = []
    for w in re.findall(r"[A-Za-z][A-Za-z0-9'-]{2,}", text):
        lw = w.lower()
        if lw not in _STOPWORDS:
            tokens.append(lw)
    for run in re.findall(r"[一-鿿]{2,}", text):
        for size in (2, 3):
            for i in range(len(run) - size + 1):
                gram = run[i:i + size]
                if gram not in _STOPWORDS:
                    tokens.append(gram)
    return tokens


def _extract_keywords(text: str, limit: int = _MAX_KEYWORDS) -> list[dict]:
    counts: dict[str, int] = {}
    for t in _tokenize(text):
        counts[t] = counts.get(t, 0) + 1
    # 只保留出现 2 次以上的词块,避免噪声;不足则放宽到 1 次
    ranked = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    picked = [kv for kv in ranked if kv[1] >= 2][:limit]
    if len(picked) < limit:
        seen = {k for k, _ in picked}
        picked += [kv for kv in ranked if kv[0] not in seen][: limit - len(picked)]
    return [{"term": k, "count": n} for k, n in picked]


def _schema_types(soup) -> list[str]:
    types: list[str] = []
    for sc in soup.find_all("script", attrs={"type": re.compile(r"ld\+json|json-ld", re.I)}):
        raw = sc.string or ""
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            continue
        items = data if isinstance(data, list) else [data]
        for item in items:
            if not isinstance(item, dict):
                continue
            t = item.get("@type")
            if isinstance(t, str):
                types.append(t)
            elif isinstance(t, list):
                types.extend(str(x) for x in t)
    return sorted(set(types))


def _link_stats(soup, url: str | None) -> dict:
    host = urlparse(url).hostname if url else None
    internal = external = 0
    for a in soup.find_all("a", href=True):
        href = a["href"].strip()
        if not href or href.startswith(("#", "mailto:", "tel:", "javascript:")):
            continue
        absolute = urljoin(url, href) if url else href
        target = urlparse(absolute).hostname
        if not target:
            continue
        if host and target == host:
            internal += 1
        else:
            external += 1
    return {"internal": internal, "external": external}


def analyze_page(*, html: str, url: str | None = None, keyword: str | None = None) -> dict:
    """提取竞品/自有页面的结构指标。纯规则,不调用模型。"""
    soup = BeautifulSoup(html, "html.parser")

    audit = audit_html(html=html, url=url, keyword=keyword)

    heading_tags: dict[str, list[str]] = {f"h{i}": [] for i in range(1, 7)}
    for tag in soup.find_all(["h1", "h2", "h3", "h4", "h5", "h6"]):
        text = tag.get_text(" ", strip=True)
        if text:
            heading_tags[tag.name].append(text)

    title_tag = soup.find("title")
    title = title_tag.get_text(" ", strip=True) if title_tag else ""
    desc_tag = soup.find("meta", attrs={"name": re.compile(r"^description$", re.I)})
    description = desc_tag.get("content", "").strip() if desc_tag else ""

    imgs = soup.find_all("img")
    missing_alt = sum(1 for img in imgs if not (img.get("alt") or "").strip())

    body_text = soup.get_text(" ", strip=True)
    lists = {
        "ul": len(soup.find_all("ul")),
        "ol": len(soup.find_all("ol")),
        "li": len(soup.find_all("li")),
    }
    geo_checks = audit["geo"]["checks"]
    has_faq = any(c["label"] == "faq_structure" and c["ok"] for c in geo_checks)

    return {
        "url": url,
        "title": title,
        "title_length": len(title),
        "description": description,
        "description_length": len(description),
        "word_count": _word_count(body_text),
        "headings": {k: v[:_MAX_HEADINGS] for k, v in heading_tags.items()},
        "heading_counts": {k: len(v) for k, v in heading_tags.items()},
        "h2_count": len(heading_tags["h2"]),
        "images": {"total": len(imgs), "missing_alt": missing_alt},
        "lists": lists,
        "tables": len(soup.find_all("table")),
        "has_faq": has_faq,
        "schema_types": _schema_types(soup),
        "links": _link_stats(soup, url),
        "keywords": _extract_keywords(body_text),
        "seo_score": audit["score"],
        "geo_score": audit["geo"]["score"],
        "seo_issues": [
            {"type": i["type"], "severity": i["severity"], "message": i["message"]}
            for i in audit["issues"]
        ],
        "geo_checks": geo_checks,
    }


# ---------- 确定性对比 ----------

def _verdict(own: float, best: float) -> str:
    """own 相对竞品最优值的强弱判定。"""
    if best <= 0:
        return "ok"
    ratio = own / best
    if ratio >= 0.95:
        return "strong"
    if ratio >= 0.6:
        return "ok"
    return "weak"


def _build_comparison(own: dict, rivals: list[dict]) -> list[dict]:
    def best_of(path: str) -> float:
        vals = []
        for r in rivals:
            v = r
            for part in path.split("."):
                v = (v or {}).get(part) if isinstance(v, dict) else None
            if isinstance(v, (int, float)):
                vals.append(float(v))
        return max(vals) if vals else 0.0

    def avg_of(path: str) -> float:
        vals = []
        for r in rivals:
            v = r
            for part in path.split("."):
                v = (v or {}).get(part) if isinstance(v, dict) else None
            if isinstance(v, (int, float)):
                vals.append(float(v))
        return round(sum(vals) / len(vals)) if vals else 0.0

    def own_of(path: str) -> float:
        v = own
        for part in path.split("."):
            v = (v or {}).get(part) if isinstance(v, dict) else None
        return float(v) if isinstance(v, (int, float)) else 0.0

    specs = [
        ("word_count", "正文词数", "字"),
        ("h2_count", "H2 小节数", "个"),
        ("images.total", "图片总数", "张"),
        ("tables", "表格数", "个"),
        ("lists.li", "列表项数", "项"),
        ("seo_score", "SEO 分", "分"),
        ("geo_score", "GEO 分", "分"),
    ]
    rows = []
    for path, label, unit in specs:
        own_val = own_of(path)
        rows.append({
            "metric": path,
            "label": label,
            "unit": unit,
            "own": int(own_val),
            "rivalBest": int(best_of(path)),
            "rivalAvg": int(avg_of(path)),
            "verdict": _verdict(own_val, best_of(path)),
        })
    return rows


def _normalize_heading(text: str) -> set[str]:
    return {t for t in _tokenize(text) if len(t) > 1}


def _uncovered_headings(own: dict, rivals: list[dict]) -> list[dict]:
    """竞品有、自己页面没有的小节(按词块重叠做模糊匹配)。"""
    own_sets = [_normalize_heading(h) for h in own["headings"]["h2"] + own["headings"]["h3"]]
    out: list[dict] = []
    seen: set[str] = set()
    for r in rivals:
        for h in r["headings"]["h2"] + r["headings"]["h3"]:
            tokens = _normalize_heading(h)
            if not tokens:
                continue
            key = " ".join(sorted(tokens))
            if key in seen:
                continue
            covered = False
            for s in own_sets:
                if not s:
                    continue
                overlap = len(tokens & s) / len(tokens)
                if overlap >= 0.6:
                    covered = True
                    break
            if not covered:
                seen.add(key)
                out.append({"heading": h, "domain": r.get("domain") or r.get("url")})
    return out[:20]


def _salvage_gap(text: str) -> dict | None:
    """小模型偶发 JSON 未闭合时,尝试直接捞出 gaps 数组。"""
    m = re.search(r'"gaps"\s*:\s*(\[.*?\])\s*[,}]', text, re.S)
    if not m:
        return None
    try:
        gaps = json.loads(m.group(1))
        if isinstance(gaps, list) and gaps:
            return {"gaps": gaps}
    except json.JSONDecodeError:
        pass
    return None


_GAP_SYSTEM = (
    "你是资深 SEO/内容策略分析师。对照竞品页面结构,找出自己页面的内容缺口。"
    "必须只输出一个 JSON 对象,不要解释文字、不要 markdown 代码块。"
)


def gap_analysis(*, own: dict, rivals: list[dict], keyword: str | None = None) -> dict:
    """自有页面 vs 竞品的对比分析。确定性部分始终返回,模型建议失败时降级。"""
    comparison = _build_comparison(own, rivals)
    uncovered = _uncovered_headings(own, rivals)

    own_outline = "\n".join(
        f"- {h}" for h in own["headings"]["h2"] + own["headings"]["h3"]
    ) or "(无 H2/H3)"
    rival_outline = "\n".join(
        f"[{r.get('domain') or r.get('url')}] " + " | ".join(r["headings"]["h2"][:12])
        for r in rivals
    ) or "(无竞品)"

    weak = [f"{c['label']}: 我方 {c['own']}{c['unit']} vs 竞品最优 {c['rivalBest']}{c['unit']}"
            for c in comparison if c["verdict"] == "weak"]
    weak_line = "\n".join(f"- {w}" for w in weak) or "(无明显落后指标)"

    user_prompt = f"""请对比下面自己页面与竞品页面的内容结构,输出内容缺口与补充建议。

目标关键词: {keyword or '(未提供)'}

自己页面的 H2/H3:
{own_outline}

竞品页面的 H2:
{rival_outline}

竞品有、我方没有的小节(规则匹配结果):
{chr(10).join('- ' + u['heading'] for u in uncovered) or '(无)'}

我方明显落后的指标:
{weak_line}

输出要求:
必须只输出一个 JSON 对象,不要输出任何其他文字、不要用 markdown 代码块:
{{"gaps":[{{"topic":"缺失的主题","covered_by":["覆盖该主题的竞品域名"],"why":"为什么值得补","priority":"high|medium|low"}}],"outline_additions":["建议新增的 H2 标题"],"recommendations":["整体改进建议"]}}

约束:
1. gaps 输出 3-6 条,只写竞品确实覆盖而我方缺失的主题。
2. recommendations 输出 2-4 条,必须具体、可执行。
3. 用中文回答,不要复述题目。"""

    result = None
    gaps: list = []
    additions: list = []
    recommendations: list = []
    last_error: Exception | None = None

    for attempt in range(3):
        try:
            result = model_router.chat(
                [
                    {"role": "system", "content": _GAP_SYSTEM},
                    {"role": "user", "content": user_prompt},
                ],
                temperature=0.3,
                max_tokens=4096,
            )
            try:
                data = _extract_json(result.content)
            except ApiError:
                data = _salvage_gap(result.content) or {}
            cand_gaps = data.get("gaps")
            if isinstance(cand_gaps, list) and cand_gaps:
                gaps = cand_gaps
                cand_add = data.get("outline_additions")
                cand_rec = data.get("recommendations")
                additions = cand_add if isinstance(cand_add, list) else []
                recommendations = cand_rec if isinstance(cand_rec, list) else []
                break
            # 解析成功但无有效内容 → 重试,且不算错误
            last_error = None
        except (ModelNotFoundError, ModelUnavailableError) as e:
            last_error = e
            logger.warning("competitor gap 模型不可用: %s", e)
            break
        except ApiError as e:
            last_error = e
            logger.warning("competitor gap 第 %s 次 JSON 解析失败: %s", attempt + 1, e)
        except Exception as e:  # noqa: BLE001 - 模型异常统一降级
            last_error = e
            logger.warning("competitor gap model call failed: %s", e)
            break

    # 小模型常只返回 gaps,漏掉 else 两段;此时用规则结果兜底,保证页面有可执行的小节建议
    if not additions and uncovered:
        additions = [u["heading"] for u in uncovered[:5]]

    return {
        "keyword": keyword,
        "own": {
            "url": own.get("url"),
            "title": own.get("title"),
            "word_count": own.get("word_count"),
            "h2_count": own["heading_counts"]["h2"],
            "seo_score": own.get("seo_score"),
            "geo_score": own.get("geo_score"),
        },
        "rivalCount": len(rivals),
        "comparison": comparison,
        "uncoveredHeadings": uncovered,
        "gaps": gaps,
        "outlineAdditions": additions,
        "recommendations": recommendations,
        "model": result.model if result else None,
        "provider": result.provider if result else None,
        "latency_ms": result.latency_ms if result else 0,
        "model_error": (str(last_error)[:300] if last_error else (None if gaps else "模型未返回有效内容缺口")),
    }
