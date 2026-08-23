import json
import logging
import re
from bs4 import BeautifulSoup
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
      scripts = soup.find_all("script", attrs={"type": re.compile(r"json-ld", re.I)})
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
      words = len(text_lower.split())
      if words < 200:
          _issue(issues, "length", "low", f"正文偏短({words} 词)", "建议正文 ≥ 300 词以支撑关键词覆盖。")

      return {
          "url": url,
          "score": _score(issues),
          "issues": issues,
          "suggestions": suggestions,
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