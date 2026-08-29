import json
import logging
import re
from bs4 import BeautifulSoup
from . import model_router
from .content_service import _extract_json
from .errors import ApiError, ModelNotFoundError, ModelUnavailableError
logger = logging.getLogger(__name__)
  # 各检查项在总分 100 中的权重
_WEIGHTS = {
      "h1": 15,
      "hierarchy": 15,
      "title": 15,
      "description": 10,
      "images": 15,
      "schema": 15,
      "keyword": 10,
      "length": 5,
  }

_CJK_RE = re.compile("[一-鿿㐀-䶿豈-﫿぀-ヿ가-힯]")


def _word_count(text: str) -> int:
    """粗略词数:拉丁词按字母/数字串计,CJK 逐字计,兼容中英混排。"""
    latin = len(re.findall(r"[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*", text))
    return latin + len(_CJK_RE.findall(text))


def _geo_report(soup) -> dict:
    """GEO 友好度检查:直接答案块 / 列表 / 表格 / FAQ / Schema,返回 {score, checks}。"""
    def _heading_contains(*needles: str) -> bool:
        for h in soup.find_all(["h2", "h3"]):
            t = h.get_text(" ", strip=True).lower()
            if any(n in t for n in needles):
                return True
        return False

    checks: list[dict] = []
    # 1) 顶部直接答案块:h1 之后、首个 h2/h3 之前存在 <=60 词的短段落
    answer_ok = False
    h1 = soup.find("h1")
    if h1 is not None:
        sib = h1.find_next_sibling()
        while sib is not None:
            if sib.name in ("h2", "h3"):
                break
            if sib.name == "p":
                words = _word_count(sib.get_text(" ", strip=True))
                answer_ok = 0 < words <= 60
                break
            sib = sib.find_next_sibling()
    checks.append({
        "label": "answer_block",
        "ok": answer_ok,
        "detail": "h1后应有可直接回答问题的短段落(≤60 词/字)" if not answer_ok else "h1后存在直接答案块",
    })
     # 2) 列表结构
    list_ok = soup.find("li") is not None
    checks.append({
          "label": "list_structure",
          "ok": list_ok,
          "detail": "建议用 <ul>/<ol> 列表承载要点,便于 AI 摘录" if not list_ok else "包含列表结构",
      })
    # 3) 表格结构
    table_ok = soup.find("table") is not None
    checks.append({
          "label": "table_structure",
          "ok": table_ok,
          "detail": "建议用 <table> 呈现对比/数据,提升被引用概率" if not table_ok else "包含表格结构",
      })
    # 4) FAQ 结构
    faq_ok = soup.find("details") is not None or _heading_contains("faq", "常见问题")
    checks.append({
          "label": "faq_structure",
          "ok": faq_ok,
          "detail": "建议提供 FAQ(<details> 或 FAQ 标题),直接命中问答型查询" if not faq_ok else "包含 FAQ 结构",
      })
    # 5) JSON-LD Schema
    schema_ok = soup.find("script", attrs={"type": re.compile(r"ld\+json|json-ld", re.I)}) is not None
    checks.append({
          "label": "schema_jsonld",
          "ok": schema_ok,
          "detail": "建议添加 Article/FAQPage JSON-LD,增强结构化可见性" if not schema_ok else "包含 JSON-LD Schema",
      })
    ok_count = sum(1 for c in checks if c["ok"])
    return {"score": round(100 * ok_count / len(checks)), "checks": checks}


def audit_html(*, html: str, url: str | None = None, keyword: str | None = None) -> dict:
      soup = BeautifulSoup(html, "html.parser")
      issues: list[dict] = []
      suggestions: list[str] = []

      # ---- H 标签 ----
      h1s = [h.get_text(" ", strip=True) for h in soup.find_all("h1")]
      if len(h1s) == 0:
          _issue(issues, "h1", "high", "缺少 H1 标签", "页面应只有一个 H1 作为主标题。")
      elif len(h1s) > 1:
          _issue(issues, "h1", "high", f"存在 {len(h1s)} 个 H1", "只保留一个 H1,其余改为 H2。")

      prev = 0
      for tag in soup.find_all(["h1", "h2", "h3", "h4", "h5", "h6"]):
          level = int(tag.name[1])
          if prev and level > prev + 1:
              _issue(issues, "hierarchy", "medium",
                     f"{tag.name.upper()} 前缺少 {prev + 1} 级标题",
                     "标题层级应逐级递增,不要跳级。")
          prev = level

      text_lower = soup.get_text(" ", strip=True).lower()
      if keyword and keyword.lower() not in text_lower:
          _issue(issues, "keyword", "medium", "正文未包含目标关键词",
                 f"请在正文/H 标签中自然加入关键词: {keyword}")
      else:
          suggestions.append("正文已包含目标关键词,建议在 H1/H2 中也出现关键词。")

      # ---- Meta ----
      title_tag = soup.find("title")
      title_text = title_tag.get_text(" ", strip=True) if title_tag else ""
      title_len = len(title_text)
      if not title_text:
          _issue(issues, "title", "high", "缺少 <title>", "Meta 标题影响搜索结果点击率。")
      elif title_len < 30:
          _issue(issues, "title", "medium", f"标题过短({title_len} 字)", "建议 30-60 字。")
      elif title_len > 60:
          _issue(issues, "title", "medium", f"标题过长({title_len} 字)", "建议 30-60 字,避免被截断。")

      desc_tag = soup.find("meta", attrs={"name": re.compile(r"^description$", re.I)})
      desc = desc_tag.get("content", "").strip() if desc_tag else ""
      desc_len = len(desc)
      if not desc:
          _issue(issues, "description", "high", "缺少 meta description", "建议 50-160 字。")
      elif desc_len < 50:
          _issue(issues, "description", "medium", f"描述过短({desc_len} 字)", "建议 50-160 字。")
      elif desc_len > 160:
          _issue(issues, "description", "medium", f"描述过长({desc_len} 字)", "建议 50-160 字。")

      # ---- 图片 Alt ----
      imgs = soup.find_all("img")
      missing_alt = 0
      stuff_alt = 0
      for img in imgs:
          alt = (img.get("alt") or "").strip()
          if not alt:
              missing_alt += 1
          elif len(alt) > 100:
              stuff_alt += 1
      if imgs and missing_alt == len(imgs):
          _issue(issues, "images", "high", "所有图片缺少 Alt",
                 "图片 alt 缺失会影响图片 SEO 与可访问性。")
      elif missing_alt:
          _issue(issues, "images", "medium", f"{missing_alt}/{len(imgs)} 张图片缺少 Alt",
                 "为每张图片补充描述性 alt。")
      if stuff_alt:
          _issue(issues, "images", "medium", f"{stuff_alt} 个 alt 疑似堆砌/过长",
                 "alt 应简洁描述图片内容。")

      # ---- Schema ----
      scripts = soup.find_all("script", attrs={"type": re.compile(r"ld\+json|json-ld", re.I)})
      if not scripts:
          _issue(issues, "schema", "medium", "缺少 JSON-LD 结构化数据",
                 "建议添加 Article/FAQPage Schema 提升 GEO 可见性。")
      else:
          for sc in scripts:
              raw = sc.string or ""
              try:
                  data = json.loads(raw)
              except json.JSONDecodeError:
                  _issue(issues, "schema", "high", "JSON-LD 语法错误", "请修正 JSON 语法。")
                  continue
              items = data if isinstance(data, list) else [data]
              for item in items:
                  if not isinstance(item, dict):
                      continue
                  if "@context" not in item:
                      _issue(issues, "schema", "medium", "JSON-LD 缺少 @context", "建议补充 @context 字段。")
                  if "@type" not in item:
                      _issue(issues, "schema", "medium", "JSON-LD 缺少 @type", "建议补充 @type 字段。")

      # ---- 长度 ----
      words = _word_count(text_lower)
      if words < 200:
          _issue(issues, "length", "low", f"正文偏短({words} 词)", "建议正文 ≥ 300 词以支撑关键词覆盖。")

      return {
          "url": url,
          "score": _score(issues),
          "issues": issues,
          "suggestions": suggestions,
          "geo": _geo_report(soup),
      }


def _issue(issues: list[dict], type_: str, severity: str, message: str, suggestion: str) -> None:
      issues.append({"type": type_, "severity": severity, "message": message, "suggestion": suggestion})


def _score(issues: list[dict]) -> int:
      penalty = {"high": 8, "medium": 4, "low": 1}
      used: dict[str, float] = {}
      for it in issues:
          used[it["type"]] = max(used.get(it["type"], 0), penalty[it["severity"]])
      total = sum(_WEIGHTS.values())
      deducted = sum(min(_WEIGHTS.get(k, 0), v) for k, v in used.items())
      return max(0, min(100, int(round(100 * (1 - deducted / total)))))


_REWRITE_SYSTEM = (
    "你是资深 SEO 编辑。根据页面现状与审计发现的问题,"
    "输出具体、可直接替换的改写建议。必须只输出一个 JSON 对象,不要解释文字、不要 markdown 代码块。"
)

# 改写建议可覆盖的类型(用于提示模型,不做强校验)
_REWRITE_CATEGORIES = "title|meta|h1|hierarchy|paragraph|keyword|schema|alt|length|general"


def _salvage_suggestions(text: str) -> list | None:
    """小模型偶发在 JSON 对象未闭合/带尾缀时,尝试直接从原文里捞出 suggestions 数组。"""
    m = re.search(r'"suggestions"\s*:\s*(\[.*\])', text, re.S)
    if not m:
        return None
    try:
        arr = json.loads(m.group(1))
        if isinstance(arr, list) and arr:
            return arr
    except json.JSONDecodeError:
        pass
    return None


def generate_rewrite_suggestions(*, html: str, url: str | None = None, keyword: str | None = None) -> dict:
      """基于规则审计 + 模型分析输出具体改写建议。
      规则部分(issues)用 audit_html 得到,模型只负责把它翻译成可直接替换的文本。
      模型失败时降级返回空列表 + model_error,不影响审计主流程。
      """
      audit = audit_html(html=html, url=url, keyword=keyword)
      issues = audit["issues"]

      soup = BeautifulSoup(html, "html.parser")
      title_tag = soup.find("title")
      title_text = title_tag.get_text(" ", strip=True) if title_tag else ""
      desc_tag = soup.find("meta", attrs={"name": re.compile(r"^description$", re.I)})
      desc_text = desc_tag.get("content", "").strip() if desc_tag else ""
      h1s = [h.get_text(" ", strip=True) for h in soup.find_all("h1")]
      body_text = soup.get_text(" ", strip=True)[:1500]

      sev_order = {"high": 0, "medium": 1, "low": 2}
      top_issues = sorted(issues, key=lambda i: sev_order.get(i["severity"], 3))[:6]
      issue_lines = "\n".join(
          f"- [{it['severity']}] {it['type']}: {it['message']} (建议:{it['suggestion']})"
          for it in top_issues
      ) or "(未发现结构问题)"

      user_prompt = f"""你是 SEO 编辑。请根据下方信息输出改写建议。

关键词: {keyword or '(未提供)'}
当前标题: {title_text or '(缺失)'}
Meta 描述: {desc_text or '(缺失)'}
H1: {h1s[0] if h1s else '(缺失)'}
正文开头: {body_text[:800]}

审计发现的问题:
{issue_lines}

输出要求:
必须只输出一个 JSON 对象,不要输出任何其他文字、不要用 markdown 代码块:
{{"suggestions":[{{"category":"title","target":"要改的元素","issue":"对应的问题","current":"当前值(没有则空字符串)","recommendation":"可直接替换的改写内容","reason":"为什么这样改"}}]}}

约束:
1. category 只能是下列之一:{_REWRITE_CATEGORIES}
2. 输出 3-6 条。recommendation 必须给出可直接使用的具体文本,不要泛泛而谈。
3. 用中文回答。标题建议 30-60 字,Meta 描述建议 50-160 字。"""

      # 小模型偶发返回空/不可解析 JSON,最多重试 2 次;JSON 解析失败(ApiError)才重试,
      # 基础设施类错误(模型不可用等)直接降级返回,避免无谓等待。
      suggestions: list = []
      result = None
      last_error: Exception | None = None
      for attempt in range(3):
          try:
              result = model_router.chat(
                  [
                      {"role": "system", "content": _REWRITE_SYSTEM},
                      {"role": "user", "content": user_prompt},
                  ],
                  temperature=0.2,
                  max_tokens=4096,
              )
              data = _extract_json(result.content)
              cand = data.get("suggestions")
              if isinstance(cand, list) and cand:
                  suggestions = cand
                  break
              cand = _salvage_suggestions(result.content)
              if cand:
                  suggestions = cand
                  break
              last_error = None  # 解析成功但无内容 → 重试
          except (ModelNotFoundError, ModelUnavailableError) as e:
              last_error = e
              logger.warning("rewrite suggestions 模型不可用: %s", e)
              break
          except ApiError as e:
              last_error = e
              logger.warning("rewrite suggestions 第 %s 次 JSON 解析失败: %s", attempt + 1, e)
          except Exception as e:
              last_error = e
              logger.warning("rewrite suggestions model call failed: %s", e)
              break

      if not suggestions:
          return {
              "suggestions": [],
              "model": result.model if result else None,
              "provider": result.provider if result else None,
              "latency_ms": result.latency_ms if result else 0,
              "audit_score": audit["score"],
              "issue_count": len(issues),
              "model_error": (str(last_error)[:300] if last_error else "模型未返回有效改写建议"),
          }

      return {
          "suggestions": suggestions,
          "model": result.model,
          "provider": result.provider,
          "latency_ms": result.latency_ms,
          "audit_score": audit["score"],
          "issue_count": len(issues),
      }