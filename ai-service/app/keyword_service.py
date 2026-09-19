import json
import logging
import math

import numpy as np

from . import model_router, serp_service
from .errors import ApiError

logger = logging.getLogger(__name__)

_INTENTS = ("informational", "transactional", "navigational", "commercial")
_INTENT_BONUS = {
      "transactional": 1.0,
      "commercial": 0.8,
      "navigational": 0.5,
      "informational": 0.3,
  }
_ANALYZE_BATCH = 15
_EMBED_BATCH = 32
# 向量相似度聚类阈值：与簇内成员的平均余弦相似度 >= 此值即并入该簇（按 nomic-embed-text 实测 0.5-0.7 区间调优）
_CLUSTER_SIM_THRESHOLD = 0.55

_SYSTEM_PROMPT = "你是关键词研究专家，擅长挖掘长尾词、判断搜索意图、估算搜索量与竞争度，并为关键词做主题聚类。"


def expand(*, seed: str, count: int = 10) -> dict:
      count = max(3, min(count, 30))
      # SERP 是增强项:SearXNG 没开是开发期常态,safe_search 永不抛异常,
      # 失败即安静降级回纯模型路径(见 serp_service 模块 docstring 的 D2)。
      context, serp_status, serp_message = serp_service.safe_search(seed)
      result = model_router.chat(
          [
              {"role": "system", "content": _SYSTEM_PROMPT},
              {"role": "user", "content": _build_prompt(seed, count, context)},
          ],
          temperature=0.6,
      )
      keywords, cluster_meta = _cluster_keywords(_parse_keywords(result.content))
      # 打 source 判定必须在聚类之后:聚类会重建 dict(item = dict(k)),
      # 提前附加的字段虽然会被拷贝下去,但判定要用最终关键词文本更稳妥。
      serp_service.ground_keywords(keywords, context)
      for k in keywords:
          k["priority_score"] = _score_priority(k)
      return {
          "keywords": keywords,
          "count": len(keywords),
          "model": result.model,
          "provider": result.provider,
          "latency_ms": result.latency_ms,
          # Ollama 分段时间(加载/预填/生成 token 数):区分「加载慢」与「生成慢」,
          # 也是 PRD 11 可观测性要求的一部分
          "timings": result.extra.get("timings"),
          "clustering": cluster_meta,
          "serp_status": serp_status,
          "serp_result_count": len(context.get("results") or []) if context else 0,
          "serp_message": serp_message,
      }


def _build_prompt(seed: str, count: int, context: dict | None) -> str:
      """拼扩展提示词。context 为 None/空时逐字退化为改动前的纯模型提示词。"""
      grounding = ""
      if context and context.get("results"):
          refs = "\n".join(
              f"- {r.get('title') or ''}｜{(r.get('snippet') or '')[:120]}"
              for r in context["results"][:8]
              if r.get("title") or r.get("snippet")
          )
          # 只喂真实标题/摘要,不喂 extract_terms 的词表。词表是滑动窗口 n-gram,
          # 含大量跨词边界碎片(「门跑鞋」出自「热门跑鞋」),实测会把小模型带偏成
          # 「门跑鞋推荐 2026」这类拼凑词。自然语言样本才是可信的主题信号。
          grounding = f"""
  【真实 SERP 观察】下面是该词当前真实搜索结果中排名靠前的标题与摘要,请据此把握主题与真实用词。
  关键词必须是通顺、像真人会搜索的表达,不要把无意义的片段拼在一起。
  {refs}
  """

      return f"""种子关键词: {seed}
  请扩展 {count} 个相关关键词，覆盖: 长尾词、疑问词、比较词。
  对每个关键词，除关键词本身外，还需给出:
  - intent: 搜索意图，只能是 informational / transactional / navigational / commercial
  - search_volume: 估算月搜索量(1-100000 的整数)
  - kd: 估算竞争难度(0-100 的整数,越高越难排)
  - cluster: 该词所属主题簇的简短英文标签(2-5 个词),语义相近的词必须用同一个标签
  {grounding}
  只输出 JSON 数组，不要解释:
  [
    {{"keyword": "...", "intent": "informational", "search_volume": 1200, "kd": 42, "cluster": "best running shoes"}}
  ]"""


def analyze(*, keywords: list[dict]) -> dict:
      """对已存在的关键词做聚类 + 优先级评分(分批发给模型,最后全局按向量相似度归并簇)。"""
      if not keywords:
          return {"keywords": [], "count": 0, "clustering": None}
      enriched: list[dict] = []
      chat_model = None
      chat_provider = None
      for i in range(0, len(keywords), _ANALYZE_BATCH):
          parsed, chat_model, chat_provider = _analyze_batch(keywords[i:i + _ANALYZE_BATCH])
          enriched.extend(parsed)
      enriched, cluster_meta = _cluster_keywords(enriched)
      for k in enriched:
          k["priority_score"] = _score_priority(k)
      return {
          "keywords": enriched,
          "count": len(enriched),
          "model": chat_model,
          "provider": chat_provider,
          "clustering": cluster_meta,
      }


def _analyze_batch(items: list[dict]) -> list[dict]:
      lines = "\n".join(
          f"{idx}. {it['keyword']}" + (f" (intent: {it['intent']})" if it.get("intent") else "")
          for idx, it in enumerate(items, start=1)
      )
      user_prompt = f"""下面是 {len(items)} 个关键词，请对每个词补充分析:
  - intent: 搜索意图，只能是 informational / transactional / navigational / commercial
  - search_volume: 估算月搜索量(1-100000 的整数)
  - kd: 估算竞争难度(0-100 的整数,越高越难排)
  - cluster: 该词所属主题簇的简短英文标签(2-5 个词),语义相近的词必须用同一个标签

  关键词列表:
  {lines}

  只输出 JSON 数组，元素顺序与输入一致，keyword 字段必须是输入里的原词:
  [
    {{"keyword": "原词", "intent": "informational", "search_volume": 1200, "kd": 42, "cluster": "best running shoes"}}
  ]"""
      result = model_router.chat(
          [
              {"role": "system", "content": _SYSTEM_PROMPT},
              {"role": "user", "content": user_prompt},
          ],
          temperature=0.6,
      )
      parsed = _parse_keywords(result.content)
      by_keyword = {p["keyword"]: p for p in parsed}
      out: list[dict] = []
      for it in items:
          p = by_keyword.get(it["keyword"])
          if p is None:
              p = {
                  "keyword": it["keyword"],
                  "intent": it.get("intent") if it.get("intent") in _INTENTS else "informational",
                  "search_volume": 0,
                  "kd": 0,
                  "cluster": "uncategorized",
              }
          out.append(p)
      return out, result.model, result.provider


def _parse_keywords(text: str) -> list[dict]:
      data = _try_json(text)
      if data is not None:
          out: list[dict] = []
          for item in data:
              if not isinstance(item, dict):
                  continue
              kw = item.get("keyword")
              if not kw:
                  continue
              out.append({
                  "keyword": str(kw).strip(),
                  "intent": item.get("intent") if item.get("intent") in _INTENTS else "informational",
                  "search_volume": _clamp_int(item.get("search_volume"), 0, 100000),
                  "kd": _clamp_int(item.get("kd"), 0, 100),
                  "cluster": str(item.get("cluster") or "uncategorized").strip(),
              })
          if out:
              return out

      # 降级: 按行解析
      out = []
      for line in text.splitlines():
          line = line.strip().lstrip("-").strip()
          if line and not line.startswith(("[", "{")):
              out.append({
                  "keyword": line,
                  "intent": "informational",
                  "search_volume": 0,
                  "kd": 0,
                  "cluster": "uncategorized",
              })
      if not out:
          raise ApiError("模型输出无法解析为关键词列表", status_code=502, code="llm_bad_json")
      return out


def _cluster_keywords(keywords: list[dict]) -> tuple[list[dict], dict]:
      """向量相似度聚类;embedding 不可用时降级为 LLM 标签聚类。"""
      try:
          vecs: list[list[float]] = []
          res = None
          for i in range(0, len(keywords), _EMBED_BATCH):
              batch = keywords[i:i + _EMBED_BATCH]
              res = model_router.embed([k["keyword"] for k in batch])
              vecs.extend(res.embeddings)
          if len(vecs) != len(keywords):
              raise ApiError("embedding 数量与关键词数量不一致")
          return _cluster_vectors(keywords, vecs), {
              "method": "vector",
              "embed_model": res.model,
              "embed_provider": res.provider,
              "threshold": _CLUSTER_SIM_THRESHOLD,
          }
      except Exception as e:
          logger.warning("向量聚类失败,降级为 LLM 标签聚类: %s", e)
          return _assign_clusters_by_label(keywords), {
              "method": "label",
              "embed_model": None,
              "embed_provider": None,
              "threshold": None,
          }


def _cluster_vectors(keywords: list[dict], embeddings: list[list[float]]) -> list[dict]:
      """基于余弦相似度的贪心聚簇。

      预计算全量相似度矩阵;按搜索量降序选择簇种子,把与簇内成员平均相似度
      >= _CLUSTER_SIM_THRESHOLD 的词并入该簇。cluster_name 取簇内最中心的词,
      cluster_similarity 为该词对簇质心的余弦相似度。
      """
      E = np.asarray(embeddings, dtype=np.float64)
      norms = np.linalg.norm(E, axis=1, keepdims=True)
      sim = E @ E.T / np.maximum(norms @ norms.T, 1e-9)  # (n, n) 余弦相似度

      n = len(keywords)
      assignment = [-1] * n
      clusters: list[list[int]] = []
      order = sorted(range(n), key=lambda i: -(keywords[i].get("search_volume") or 0))

      for i in order:
          if assignment[i] != -1:
              continue
          cid = len(clusters)
          members = [i]
          assignment[i] = cid
          for j in order:
              if assignment[j] != -1 or j == i:
                  continue
              if float(np.mean(sim[j, members])) >= _CLUSTER_SIM_THRESHOLD:
                  members.append(j)
                  assignment[j] = cid
          clusters.append(members)

      # cluster_id 按簇大小降序分配;簇名取最中心词
      cid_order = sorted(range(len(clusters)), key=lambda c: -len(clusters[c]))
      cid_map = {old: idx + 1 for idx, old in enumerate(cid_order)}

      out: list[dict] = []
      for idx, k in enumerate(keywords):
          members = clusters[assignment[idx]]
          centroid = E[members].mean(axis=0)
          cnorm = float(np.linalg.norm(centroid))
          sim_to_centroid = float(E[idx] @ centroid / cnorm) if cnorm else 0.0
          item = dict(k)
          item["cluster_id"] = cid_map[assignment[idx]]
          item["cluster_name"] = _representative_keyword(keywords, sim, members)
          item["cluster_similarity"] = round(sim_to_centroid, 4)
          out.append(item)
      return out


def _representative_keyword(keywords: list[dict], sim: np.ndarray, members: list[int]) -> str:
      best = members[0]
      best_score = -1.0
      for idx in members:
          others = [m for m in members if m != idx]
          score = float(np.mean(sim[idx, others])) if others else 0.0
          if score > best_score:
              best_score = score
              best = idx
      return keywords[best]["keyword"]


def _assign_clusters_by_label(keywords: list[dict]) -> list[dict]:
      names: list[str] = []
      seen: set[str] = set()
      for k in keywords:
          name = (k.get("cluster") or "uncategorized").strip() or "uncategorized"
          key = name.lower()
          if key not in seen:
              seen.add(key)
              names.append(name)
      names.sort(key=str.lower)
      by_name = {name.lower(): (idx + 1, name) for idx, name in enumerate(names)}
      for k in keywords:
          name = (k.get("cluster") or "uncategorized").strip() or "uncategorized"
          cid, cname = by_name[name.lower()]
          k["cluster_id"] = cid
          k["cluster_name"] = cname
      return keywords


def _score_priority(kw: dict) -> int:
      """确定性优先级: 搜索量 50% + 竞争度 30% + 意图权重 20%。"""
      volume = max(0, kw.get("search_volume") or 0)
      kd = max(0, min(100, kw.get("kd") or 0))
      intent = kw.get("intent") or "informational"
      vol_norm = min(1.0, math.log10(volume + 1) / 5.0)  # 1..100000 → 0..1
      comp = (100 - kd) / 100.0                          # 竞争越低分越高
      bonus = _INTENT_BONUS.get(intent, 0.3)
      score = 100 * (0.50 * vol_norm + 0.30 * comp + 0.20 * bonus)
      return max(1, min(100, round(score)))


def _clamp_int(value, lo: int, hi: int) -> int:
      try:
          return max(lo, min(hi, int(float(value))))
      except (TypeError, ValueError):
          return 0


def _try_json(text: str):
      start = text.find("[")
      end = text.rfind("]")
      if start != -1 and end > start:
          try:
              return json.loads(text[start:end + 1])
          except json.JSONDecodeError:
              pass
      return None