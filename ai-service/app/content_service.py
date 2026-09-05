import json
import logging
from . import model_router
from .errors import ApiError, ModelNotFoundError, ModelUnavailableError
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
# ---------- 分阶段写作(PRD 7.2 P0 / 8.1):逐段独立生成 + 语义重试 + 失败降级 ----------
_STAGED_SYSTEM = "你是资深 SEO 内容作者,按用户给定小节撰写结构清晰、GEO 友好的 HTML 正文片段,不要多余开场白。"
_FAQ_HEADING_RE = re.compile(r"faq|frequently\s*asked|常见问题", re.I)


def _build_stage_plan(outline: dict) -> list[dict]:
    """把扁平 outline.sections 拆成分阶段 plan。纯函数,生成与单段重试共用保证 stage_key 稳定。
    每个 h2 为一个 section 段;h2 前无归属的孤儿 h3 提升为独立 section;
    outline 无 FAQ 类小节时末尾追加 faq 段;intro 始终在最前。
    """
    items = outline.get("sections") or []
    groups: list[dict] = []
    cur: dict | None = None
    for it in items:
        typ = it.get("type")
        text = (it.get("text") or "").strip()
        if not text:
            continue
        if typ == "h2":
            if cur is not None:
                groups.append(cur)
            cur = {"heading": text, "suggestions": it.get("suggestions"), "children": []}
        elif typ == "h3":
            if cur is not None:
                cur["children"].append({"text": text, "suggestions": it.get("suggestions")})
            else:
                groups.append({"heading": text, "suggestions": it.get("suggestions"), "children": []})
        else:
            if cur is not None:
                groups.append(cur)
                cur = None
            groups.append({"heading": text, "suggestions": it.get("suggestions"), "children": []})
    if cur is not None:
        groups.append(cur)

    plan: list[dict] = []
    for i, g in enumerate(groups):
        plan.append({"key": f"section-{i}", "kind": "section", **g})
    if not any(_FAQ_HEADING_RE.search(s["heading"] or "") for s in plan):
        plan.append({
            "key": "faq", "kind": "faq", "heading": "常见问题 FAQ",
            "suggestions": "针对目标关键词给出 2-4 个用户最常问的问题并直接作答",
            "children": [],
        })
    plan.insert(0, {"key": "intro", "kind": "intro", "heading": "", "suggestions": "", "children": []})
    return plan


def _clean_fragment(html: str, *, heading: str | None = None, intro: bool = False) -> str:
    """规范化单段模型输出:剥代码围栏 / 移除 h1 / 多余的 h2 降为 h3 / h4-h6 降为 h3。
    intro 模式只保留紧跟 h1 的单个 <p>(供 audit answer-block 判定);section 模式保证以
    确定性 <h2>{heading}</h2> 开头,使 fragment 可整段替换。
    """
    raw = re.sub(r"^```[a-zA-Z]*\s*", "", (html or "").strip())
    raw = re.sub(r"```\s*$", "", raw).strip()
    soup = BeautifulSoup(raw, "html.parser")
    container = soup.body if soup.body is not None else soup

    for t in soup.find_all("h1"):
        t.unwrap()
    for t in soup.find_all(["h4", "h5", "h6"]):
        t.name = "h3"
    h2s = soup.find_all("h2")
    for t in h2s[1:]:
        t.name = "h3"

    if intro:
        for t in soup.find_all(["h2", "h3"]):
            t.unwrap()
        first_p = soup.find("p")
        if first_p is not None:
            return str(first_p)
        text = container.get_text(" ", strip=True)
        if text:
            p = soup.new_tag("p")
            p.string = text[:400]
            return str(p)
        return "<p></p>"

    if heading:
        first_h2 = soup.find("h2")
        if first_h2 is None:
            first_h2 = soup.new_tag("h2")
            first_h2.string = heading
            container.insert(0, first_h2)
        else:
            if first_h2.get_text(" ", strip=True) != heading:
                first_h2.clear()
                first_h2.string = heading
            container.insert(0, first_h2.extract())
    return "".join(str(c) for c in container.contents).strip()


def _frag_ok(frag_html: str, *, intro: bool = False) -> bool:
    if not frag_html:
        return False
    text = BeautifulSoup(frag_html, "html.parser").get_text(" ", strip=True)
    return len(text) >= (4 if intro else 40)


def _stage_prompt(stage: dict, keyword: str, context_chunks: list[dict]) -> str:
    rag = _rag_context(context_chunks)
    kind = stage["kind"]
    if kind == "intro":
        return (
            f"关键词: {keyword}\n参考资料: {rag}\n"
            "请写文章开头的直接答案块:用 1-3 句话直接回答用户围绕该关键词最想知道的问题(中文不超过 60 字)。\n"
            "只输出一个 <p> 段落,不要任何标题、不要列表、不要 markdown。"
        )
    heading = stage["heading"]
    sug = stage.get("suggestions") or ""
    children = stage.get("children") or []
    child_lines = "\n".join(
        f"- <h3>{c['text']}</h3>: {c.get('suggestions') or ''}" for c in children
    ) or "(无子小节)"
    is_faq = kind == "faq"
    what = "常见问题 FAQ" if is_faq else "一个文章小节"
    extra = (
        "给 2-4 个问答,每个用 <details><summary>问题</summary><p>答案</p></details>,直接命中问答型查询。"
        if is_faq
        else "内容要 GEO 友好:可包含要点列表 <ul>/<li>,需要时用 <table> 对比;正文自然融入关键词与上述子小节要点。"
    )
    return (
        f"关键词: {keyword}\n{what}标题: {heading}\n写作要点: {sug or '(无)'}\n子小节:\n{child_lines}\n参考资料: {rag}\n"
        f"请撰写该{what}的正文 HTML,必须以 <h2>{heading}</h2> 开头,子小节用 <h3> 标题分隔对应段落。\n"
        f"{extra}\n只输出该小节的 HTML 正文,不要 <h1>、不要 <html>/<head>/<body> 外壳、不要 markdown 代码块。"
    )


def generate_stage(*, keyword: str, outline: dict, stage_key: str, context_chunks: list[dict],
                   provider: str | None = None, model: str | None = None) -> dict:
    """生成/重试单个阶段。infra 错误由 model_router 已内部重试+回退,这里直接降级不再叠重试;
    仅对「内容过短/为空」做一次语义重试(temperature 降低)。"""
    stage = next((s for s in _build_stage_plan(outline) if s["key"] == stage_key), None)
    if stage is None:
        raise ApiError(f"未知分阶段 key: {stage_key}", status_code=400, code="bad_stage_key")
    intro = stage["kind"] == "intro"
    heading = stage["heading"] if not intro else ""
    prompt = _stage_prompt(stage, keyword, context_chunks)
    attempts = 2
    for attempt in range(attempts):
        try:
            res = model_router.chat(
                [
                    {"role": "system", "content": _STAGED_SYSTEM},
                    {"role": "user", "content": prompt},
                ],
                provider=provider,
                model=model,
                temperature=0.3 if attempt else 0.6,
                max_tokens=1600,
            )
        except (ModelNotFoundError, ModelUnavailableError) as e:
            return {"html": "", "status": "degraded", "error": str(e), "retries": attempt,
                    "model": model, "provider": provider, "latency_ms": 0}
        frag = _clean_fragment(res.content, heading=heading or None, intro=intro)
        if _frag_ok(frag, intro=intro):
            return {"html": frag, "status": "ok", "error": None, "retries": attempt,
                    "model": res.model, "provider": res.provider, "latency_ms": res.latency_ms}
        logger.warning("分阶段 '%s' 第 %s 次内容过短,降低温度重试", stage_key, attempt + 1)
    return {"html": "", "status": "degraded", "error": "多次未返回有效正文", "retries": attempts,
            "model": model, "provider": provider, "latency_ms": 0}


def generate_article_staged(*, keyword: str, outline: dict, context_chunks: list[dict],
                            provider: str | None = None, model: str | None = None) -> dict:
    """按 plan 逐段生成并拼装全文。失败段降级(跳过并记入 degraded),全文不因单段失败丢弃。
    返回 html 及各 fragment(含 html)供前端整段替换重拼。"""
    plan = _build_stage_plan(outline)
    title = (outline.get("title") or keyword or "").strip()
    fragments: list[dict] = []
    degraded: list[str] = []
    last_ok = None
    for st in plan:
        r = generate_stage(keyword=keyword, outline=outline, stage_key=st["key"],
                           context_chunks=context_chunks, provider=provider, model=model)
        fragments.append({
            "key": st["key"], "kind": st["kind"], "heading": st.get("heading", ""),
            "status": r["status"], "retries": r["retries"], "html": r["html"],
            "provider": r["provider"], "model": r["model"], "latency_ms": r["latency_ms"],
        })
        if r["status"] == "ok":
            last_ok = r
        else:
            degraded.append(st["key"])
    ok_frags = [f for f in fragments if f["html"]]
    if not ok_frags:
        raise ApiError("全部正文分阶段生成失败", status_code=502, code="staged_generation_failed")
    body = "\n".join(f["html"] for f in fragments if f["html"])
    html = (f"<h1>{title}</h1>\n" + body) if title else body
    return {
        "html": html,
        "fragments": fragments,
        "degraded": degraded,
        "model": last_ok["model"] if last_ok else (model or None),
        "provider": last_ok["provider"] if last_ok else provider,
        "latency_ms": sum(f["latency_ms"] for f in fragments),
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