import json
import logging
from . import model_router
from .errors import ApiError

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


def generate_article(*, keyword: str, outline: dict, context_chunks: list[dict]) -> dict:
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
