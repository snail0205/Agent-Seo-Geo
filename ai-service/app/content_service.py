import json
import logging
from . import model_router
from .errors import ApiError
import re
from datetime import date
from bs4 import BeautifulSoup

logger = logging.getLogger(__name__)

_INTENT_HINT = {
    "informational": "信息型(用户想了解知识)",
    "transactional": "交易型(用户想购买/下单)",
    "navigational": "导航型(用户想找特定网站)",
    "commercial": "商业调研型(用户在比较产品)",
}

_OUTLINE_SYSTEM = (
    "你是资深SEO内容策略师。根据给定关键词、搜索意图和参考资料,"
    "输出一个结构化文章大纲。必须只输出一个JSON,不要任何解释文字。"
)


def _rag_context(chunks: list[dict], limit: int = 6) -> str:
    if not chunks:
        return "(无参考资料,请基于常识撰写,并在正文中标注可信度低)"
    lines = []
    for i, c in enumerate(chunks[:limit], 1):
        lines.append(f"[{i}] {c['source_url']}: {c['chunk'][:400]}")
    return "\n".join(lines)


def _extract_json(text: str) -> dict:
    start = text.find("{")
    end = text.rfind("}")
    if start != -1 and end > start:
        try:
            return json.loads(text[start:end + 1])
        except json.JSONDecodeError:
            pass
    raise ApiError("模型输出无法解析为 JSON", status_code=502, code="llm_bad_json")


def generate_outline(*, keyword: str, intent: str | None, context_chunks: list[dict]) -> dict:
    intent_txt = _INTENT_HINT.get(intent, intent or "综合")
    user_prompt = f"""关键词: {keyword}
搜索意图: {intent_txt}
参考资料: {_rag_context(context_chunks)}
请输出文章大纲 JSON,结构如下:
{{
    "title": "建议的 H1 标题",
    "meta_description": "50-160 字的 meta 描述",
    "sections": [
        {{"type": "h2", "text": "一级小节标题", "suggestions": "该节写作要点"}},
        {{"type": "h3", "text": "二级小节标题", "suggestions": "该节写作要点"}}
    ]
}}
要求:
1. 至少 5 个 section,优先 h2。
2. 紧扣关键词与搜索意图,标题里尽量包含关键词。
3. 适合 GEO:开头要有直接答案块(可直接回答问题的 summary)。
4. 只输出 JSON。"""
    outline = None
    for attempt in range(3):
        result = model_router.chat(
            [
                {"role": "system", "content": _OUTLINE_SYSTEM},
                {"role": "user", "content": user_prompt},
            ],
            temperature=0.4,
        )
        try:
            outline = _extract_json(result.content)
            break
        except ApiError:
            if attempt >= 2:
                raise
            logger.warning("大纲 JSON 解析失败(第 %s 次),重试", attempt + 1)
    if not isinstance(outline.get("sections"), list):
        raise ApiError("模型输出缺少 sections 字段", status_code=502, code="llm_bad_json")
    return {
        "outline": outline,
        "model": result.model,
        "provider": result.provider,
        "latency_ms": result.latency_ms,
    }


def generate_article(*, keyword: str, outline: dict, context_chunks: list[dict], provider: str | None = None, model: str | None = None) -> dict:
    outline_text = json.dumps(outline, ensure_ascii=False, indent=2)
    user_prompt = f"""关键词: {keyword}

文章大纲: {outline_text}
参考资料:{_rag_context(context_chunks)}
请根据大纲撰写一篇完整文章,输出为 HTML(可直接使用的标签):
- 使用 <h1> 作为主标题,<h2>/<h3> 与大纲一一对应。
- 开头 1-3 句直接回答问题,作为直接答案块。
- 正文结构最好是What is [介绍的东西], Why to choose [介绍的东西]
- 正文包含列表/表格等易被 AI 摘录的结构(GEO 友好)。
- 结尾给出一段 FAQ(2-4 个问题用 <details> 或 <h3>+<p>)。
- 最好一篇文章1200词-1800词的区间
- 只输出 HTML 正文,不要 <html>/<head>/<body> 外壳。"""

    result = model_router.chat(
        [
            {"role": "system", "content": "你是资深 SEO 内容作者,擅长写作结构化、GEO 友好的长文。"},
            {"role": "user", "content": user_prompt},
        ],
        model=model,
        provider=provider,
        temperature=0.6,
        max_tokens=4096,
    )
    html = result.content.strip()
    if html.startswith("```html"):
        html = html[7:]
    if html.startswith("```"):
        html = html[3:]
    if html.endswith("```"):
        html = html[:-3].rstrip()
    return {
        "html": html,
        "model": result.model,
        "provider": result.provider,
        "latency_ms": result.latency_ms,
    }
_GEO_ENHANCE_SYSTEM = (
    "你是资深 GEO / SEO 编辑,根据文章正文与目标关键词,"
    "输出可直接回答用户问题的摘要或FAQ. 必须只输出一个JSON对象,不要解释文字"
)

def _body_text(soup, limit: int = 900) -> str:
    return soup.get_text(" ", strip=True)[:limit]

def _parse_model_json(result):
    try:
        return _extract_json(result.content)
    except ApiError:
        return None

def _salvage_json_list(text: str, key: str) -> list | None:
    m = re.search(r'"%s"\s*:\s*(\[.*\])' % key, text, re.S)
    if not m:
        return None
    try:
        arr = json.loads(m.group(1))
        return arr if isinstance(arr,list) and arr else None
    except json.JSONDecodeError:
        return None

def _find_title(soup, keyword: str | None) -> str:
    t = soup.find("title")
    if t and t.get_text(" ", strip=True):
        return t.get_text(" ", strip=True)
    h1 = soup.find("h1")
    if h1 and h1.get_text(" ", strip=True):
        return h1.get_text(" ", strip=True)
    return keyword or "Untitled"

_GEO_ENHANCE_USER_TMPL = (
    "目标关键词: {keyword}\n"
    "文章标题: {title}\n"
    "正文开头: {body}\n\n"
    "这篇内容目前缺少以下 GEO 友好结构:{missing}\n"
    "请只输出一个 JSON 对象(不要解释文字、不要 markdown 代码块),字段如下:\n"
    "{{\n"
    '  "summary": "一段简短、可放在开头直接回答用户问题的摘要(中文 ≤60 字,英文 ≤60 词)",\n'
    '  "key_points": ["要点1", "要点2"],\n'
    '  "faq": [{{"q": "问题1", "a": "一句话答案"}}]\n'
    "}}\n"
    "约束:\n"
    "1. 内容必须贴合关键词与文章主题,不要编造原文没有的事实。\n"
    "2. summary 要像 AI 摘要一样直接回答用户想了解什么。\n"
    "3. FAQ 给 2-4 个,紧扣文章要点。"
)


def _inject_jsonld(soup, title: str, url: str | None, keyword: str | None) -> None:
    script = soup.new_tag("script", attrs={"type": "application/ld+json"})
    ld = {
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": title,
        "mainEntityOfPage": url or "https://example.com/",
        "keywords": keyword or "",
        "datePublished": date.today().isoformat(),
    }
    script.string = json.dumps(ld, ensure_ascii=False)
    if soup.head is not None:
        soup.head.append(script)
    elif soup.html is not None:
        soup.html.append(script)
    elif soup.body is not None:
        soup.body.insert(0, script)
    else:
        soup.insert(0, script)


def enhance_geo(*, html: str, url: str | None = None, keyword: str | None = None,
                provider: str | None = None, model: str | None = None) -> dict:
    """GEO 结构增强:对缺失的 answer_block/list/faq/schema 做针对性补强。
    模型负责生成摘要、要点与 FAQ 文本,规则负责把结果插回原文并注入 JSON-LD。
    模型失败时降级:只做不依赖模型的规则增强(JSON-LD),不影响主流程。
    """
    from . import audit_service

    audit_before = audit_service.audit_html(html=html, url=url, keyword=keyword)
    geo_before = audit_before.get("geo") or {"score": 0, "checks": []}
    missing = [c["label"] for c in geo_before.get("checks", []) if not c["ok"]]

    soup = BeautifulSoup(html, "html.parser")
    title = _find_title(soup, keyword)
    body = _body_text(soup)

    result = None
    data = None
    for attempt in range(3):
        try:
            result = model_router.chat(
                [
                    {"role": "system", "content": _GEO_ENHANCE_SYSTEM},
                    {"role": "user", "content": _GEO_ENHANCE_USER_TMPL.format(
                        keyword=keyword or "(未提供)", title=title, body=body,
                        missing=", ".join(missing) if missing else "(基础结构较完整,可继续优化)")},
                ],
                provider=provider,
                model=model,
                temperature=0.3,
                max_tokens=2048,
            )
        except Exception as e:
            logger.warning("geo enhance 模型调用失败: %s", e)
            break
        data = _parse_model_json(result)
        if not (isinstance(data, dict) and (data.get("summary") or data.get("key_points") or data.get("faq"))):
            data = None
        if data is not None:
            break
        salvaged = {
            "key_points": _salvage_json_list(result.content, "key_points"),
            "faq": _salvage_json_list(result.content, "faq"),
        }
        if salvaged["key_points"] or salvaged["faq"]:
            data = salvaged
            break
        logger.warning("geo enhance 第 %s 次未得到可用内容,重试", attempt + 1)

    changes: list[dict] = []

    # 1) 顶部直接答案块
    if "answer_block" in missing and isinstance(data, dict) and data.get("summary"):
        p = soup.new_tag("p")
        p.string = str(data["summary"]).strip()
        h1 = soup.find("h1")
        if h1 is not None:
            h1.insert_after(p)
        elif soup.body is not None:
            soup.body.insert(0, p)
        else:
            soup.insert(0, p)
        changes.append({"type": "answer_block", "action": "add", "detail": "标题后插入直接答案块(<=60 词)"})

    # 2) 要点列表
    key_points = data.get("key_points") if isinstance(data, dict) else None
    if "list_structure" in missing and isinstance(key_points, list) and key_points:
        ul = soup.new_tag("ul")
        for kp in key_points[:6]:
            li = soup.new_tag("li")
            li.string = str(kp)
            ul.append(li)
        if soup.body is not None:
            soup.body.append(ul)
        changes.append({"type": "list_structure", "action": "add", "detail": "追加要点列表(<ul>)"})

    # 3) FAQ
    faqs = data.get("faq") if isinstance(data, dict) else None
    if "faq_structure" in missing and isinstance(faqs, list) and faqs:
        section = soup.new_tag("section")
        h2 = soup.new_tag("h2")
        h2.string = "常见问题 FAQ"
        section.append(h2)
        added = 0
        for f in faqs[:4]:
            q = str(f.get("q", "")).strip() if isinstance(f, dict) else ""
            a = str(f.get("a", "")).strip() if isinstance(f, dict) else ""
            if not q:
                continue
            details = soup.new_tag("details")
            summary_tag = soup.new_tag("summary")
            summary_tag.string = q
            details.append(summary_tag)
            p = soup.new_tag("p")
            p.string = a
            details.append(p)
            section.append(details)
            added += 1
        if added:
            if soup.body is not None:
                soup.body.append(section)
            else:
                soup.append(section)
            changes.append({"type": "faq_structure", "action": "add", "detail": "追加 FAQ 小节(<details>)"})

    # 4) JSON-LD Schema(规则注入,不依赖模型)
    if "schema_jsonld" in missing:
        _inject_jsonld(soup, title, url, keyword)
        changes.append({"type": "schema_jsonld", "action": "add", "detail": "注入 Article JSON-LD"})

    modified = str(soup)
    geo_after_audit = audit_service.audit_html(html=modified, url=url, keyword=keyword)
    geo_after = geo_after_audit.get("geo") or {"score": 0, "checks": []}

    return {
        "html": modified,
        "changes": changes,
        "geo_before": geo_before,
        "geo_after": geo_after,
        "audit_before": audit_before,
        "audit_after": geo_after_audit,
        "model": result.model if result else None,
        "provider": result.provider if result else None,
        "latency_ms": result.latency_ms if result else 0,
        "model_error": None if changes else "模型未返回有效增强内容",
    }