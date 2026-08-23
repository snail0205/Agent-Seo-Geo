import json
import logging
from . import model_router
from .errors import ApiError

logger = logging.getLogger(__name__)


def expand(*, seed: str, count: int = 10) -> dict:
      count = max(3, min(count, 30))
      user_prompt = f"""种子关键词: {seed}
  请扩展 {count} 个相关关键词,覆盖:长尾词、疑问词、比较词。
  每个词标注搜索意图,取值只能是 informational / transactional / navigational / commercial。

  只输出 JSON 数组,结构:
  [
    {{"keyword": "...", "intent": "informational", "reason": "为什么是这个意图"}}
  ]
  只输出 JSON,不要解释。"""

      result = model_router.chat(
          [
              {"role": "system", "content": "你是关键词研究专家,擅长挖掘长尾词并判断搜索意图。"},
              {"role": "user", "content": user_prompt},
          ],
          temperature=0.6,
      )
      keywords = _parse_keywords(result.content)
      return {
          "keywords": keywords,
          "count": len(keywords),
          "model": result.model,
          "provider": result.provider,
          "latency_ms": result.latency_ms,
      }


def _parse_keywords(text: str) -> list[dict]:
      start = text.find("[")
      end = text.rfind("]")
      if start != -1 and end > start:
          try:
              data = json.loads(text[start:end + 1])
              if isinstance(data, list):
                  out = []
                  for item in data:
                      if not isinstance(item, dict):
                          continue
                      kw = item.get("keyword")
                      intent = item.get("intent")
                      if kw:
                          out.append({
                              "keyword": str(kw).strip(),
                              "intent": intent if intent in
                                  ("informational", "transactional", "navigational", "commercial")
                                  else "informational",
                          })
                  if out:
                      return out
          except json.JSONDecodeError:
              pass

      # 降级:按行解析
      out = []
      for line in text.splitlines():
          line = line.strip().lstrip("-").strip()
          if line and not line.startswith(("[", "{")):
              out.append({"keyword": line, "intent": "informational"})
      if not out:
          raise ApiError("模型输出无法解析为关键词列表", status_code=502, code="llm_bad_json")
      return out