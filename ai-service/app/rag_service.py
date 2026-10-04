import json
import logging
import re
from html import unescape

import httpx
import numpy as np
from bs4 import BeautifulSoup

from . import crawl_policy, model_router
from .config import settings
from .db import _require_pool
from .errors import ApiError

logger = logging.getLogger(__name__)

HEADERS = {
      "User-Agent": "Mozilla/5.0 (SeoGeo Agent RAG Crawler/1.0; +https://example.local)"
  }

_CHUNK_SIZE = 600
_CHUNK_OVERLAP = 80
_EMBED_BATCH = 32


def _fetch_text(url: str) -> str:
      try:
          # 走抓取合规:robots.txt 校验 + 同源限速 + 明确 UA(PRD 11 合规)。
          # 被站点规则拒绝时抛出可读原因,由 index_urls 记进 failed 列表。
          html = crawl_policy.get(url, timeout=settings.llm_timeout_seconds)
      except crawl_policy.CrawlDeniedError as e:
          raise ApiError(f"抓取被站点规则拒绝: {url} ({e})", status_code=400, code="crawl_denied")
      except crawl_policy.UnsafeUrlError as e:
          # SSRF 防护:内网/本机目标与非法协议在这里被挡下。按 400 返回可读原因,
          # 而不是让它冒泡成 500 —— 这是用户输入问题,不是服务故障。
          raise ApiError(f"地址不被允许: {url} ({e})", status_code=400, code="unsafe_url")
      except httpx.HTTPError as e:
          raise ApiError(f"抓取失败: {url} ({e})", status_code=400, code="fetch_failed")

      soup = BeautifulSoup(html, "html.parser")
      for tag in soup(["script", "style", "noscript", "nav", "footer", "header", "aside", "form"]):
          tag.decompose()
      text = soup.get_text(" ")
      text = unescape(re.sub(r"\s+", " ", text)).strip()
      if not text:
          raise ApiError(f"页面无正文内容: {url}", status_code=400, code="empty_content")
      return text


def _chunk_text(text: str) -> list[str]:
      text = re.sub(r"\s+", " ", text).strip()
      if len(text) <= _CHUNK_SIZE:
          return [text] if text else []

      chunks: list[str] = []
      start = 0
      while start < len(text):
          end = min(start + _CHUNK_SIZE, len(text))
          if end < len(text):
              cut = text.rfind(". ", start, end)
              if cut > start + 20:
                  end = cut + 1
          chunks.append(text[start:end].strip())
          start = end - _CHUNK_OVERLAP
      return [c for c in chunks if c]


def _to_vector_str(vec: list[float]) -> str:
      return "[" + ",".join(repr(x) for x in vec) + "]"


def _has_vector_column(pool) -> bool:
      """pgvector 扩展未安装时 documents 表无 embedding_vec 列,入库降级为 JSONB 向量。"""
      try:
          with pool.connection() as conn:
              cur = conn.execute(
                  "SELECT 1 FROM information_schema.columns "
                  "WHERE table_name = 'documents' AND column_name = 'embedding_vec'"
              )
              return cur.fetchone() is not None
      except Exception as e:
          logger.warning("check embedding_vec column failed: %s", e)
          return False


def _ensure_documents_table(pool) -> None:
      """原生库未跑过 RAG 时 documents 表可能不存在,入口处幂等补齐(vector 列按扩展有无切换)。

      建表之后统一再补一次 `embed_model` 列:建表语句只覆盖全新环境,
      存量库走的是 ALTER(与 infra/init.sql 同一做法)。
      """
      try:
          with pool.connection() as conn:
              cur = conn.execute("SELECT to_regclass('public.documents')")
              exists = cur.fetchone()[0] is not None
              if not exists:
                  cur = conn.execute("SELECT 1 FROM pg_extension WHERE extname = 'vector'")
                  has_vec = cur.fetchone() is not None
                  if has_vec:
                      conn.execute(
                          """
                          CREATE TABLE IF NOT EXISTS documents (
                              id            BIGSERIAL PRIMARY KEY,
                              project_id    BIGINT,
                              source_url    VARCHAR(2048),
                              content_chunk TEXT,
                              embedding     JSONB,
                              embedding_vec vector(768),
                              embed_model   VARCHAR(128),
                              metadata_json JSONB,
                              created_at    TIMESTAMPTZ DEFAULT now()
                          )
                          """
                      )
                  else:
                      conn.execute(
                          """
                          CREATE TABLE IF NOT EXISTS documents (
                              id            BIGSERIAL PRIMARY KEY,
                              project_id    BIGINT,
                              source_url    VARCHAR(2048),
                              content_chunk TEXT,
                              embedding     JSONB,
                              embed_model   VARCHAR(128),
                              metadata_json JSONB,
                              created_at    TIMESTAMPTZ DEFAULT now()
                          )
                          """
                      )
              # 记录嵌入模型:不记的话,换一次 embed 模型,新旧向量就处在不同空间,
              # 而检索照样会拿它们一起算相似度 —— 结果是"看起来能搜到,但排序毫无意义",
              # 且完全没有任何迹象说明原因。有这个列,检索侧才能把不同空间的向量排除掉。
              conn.execute("ALTER TABLE documents ADD COLUMN IF NOT EXISTS embed_model VARCHAR(128)")
      except Exception as e:
          logger.warning("ensure documents table failed: %s", e)


def _store_chunks(*, project_id: int, source_url: str, chunks: list[str]) -> tuple[str, str]:
      """分块批量向量化并写入 documents;返回 (embed_model, embed_provider)。"""
      all_embeddings: list[list[float]] = []
      embed_model = settings.default_embed_model
      embed_provider = "ollama"
      for i in range(0, len(chunks), _EMBED_BATCH):
          batch = chunks[i:i + _EMBED_BATCH]
          result = model_router.embed(batch)
          all_embeddings.extend(result.embeddings)
          embed_model = result.model
          embed_provider = result.provider

      pool = _require_pool()
      _ensure_documents_table(pool)
      has_vec = _has_vector_column(pool)
      with pool.connection() as conn:
          # 重新入库同一个来源时先清掉旧分块。以前只做 INSERT,于是"改完文章重新入库"
          # 会让新旧两版内容同时留在库里:检索结果被重复内容占满,而且旧版本可能会被判为
          # 更相关(这正是"同 URL 重复入库不清理"那个已知缺口的实际后果)。
          conn.execute(
              "DELETE FROM documents WHERE project_id = %s AND source_url = %s",
              (project_id, source_url),
          )
          for idx, (chunk, emb) in enumerate(zip(chunks, all_embeddings)):
              metadata = json.dumps({"chunk_index": idx, "chunk_count": len(chunks)})
              emb_json = json.dumps(emb)
              if has_vec:
                  conn.execute(
                      """
                      INSERT INTO documents
                          (project_id, source_url, content_chunk, embedding, embedding_vec, embed_model, metadata_json)
                      VALUES (%s, %s, %s, %s::jsonb, %s::vector, %s, %s::jsonb)
                      """,
                      (project_id, source_url, chunk, emb_json, _to_vector_str(emb), embed_model, metadata),
                  )
              else:
                  conn.execute(
                      """
                      INSERT INTO documents
                          (project_id, source_url, content_chunk, embedding, embed_model, metadata_json)
                      VALUES (%s, %s, %s, %s::jsonb, %s, %s::jsonb)
                      """,
                      (project_id, source_url, chunk, emb_json, embed_model, metadata),
                  )
      return embed_model, embed_provider


def index_urls(*, project_id: int, urls: list[str]) -> dict:
      """抓取 URL → 清洗 → 分块 → 向量化 → 入库(documents)。"""
      total_chunks = 0
      failed: list[dict] = []
      embed_model = settings.default_embed_model
      embed_provider = "ollama"

      for url in urls:
          try:
              text = _fetch_text(url)
              chunks = _chunk_text(text)
          except ApiError as e:
              failed.append({"url": url, "error": e.message})
              continue
          if not chunks:
              continue
          embed_model, embed_provider = _store_chunks(project_id=project_id, source_url=url, chunks=chunks)
          total_chunks += len(chunks)

      return {
          "urls": len(urls),
          "indexed_urls": len(urls) - len(failed),
          "chunks": total_chunks,
          "failed": failed,
          "model": embed_model,
          "provider": embed_provider,
      }


def index_text(*, project_id: int, source_name: str, text: str) -> dict:
      """粘贴文本 → 清洗 → 分块 → 向量化 → 入库(source_url=source_name)。"""
      cleaned = re.sub(r"\s+", " ", text).strip()
      chunks = _chunk_text(cleaned)
      if chunks:
          embed_model, embed_provider = _store_chunks(project_id=project_id, source_url=source_name, chunks=chunks)
      else:
          embed_model, embed_provider = settings.default_embed_model, "ollama"
      return {
          "source_name": source_name,
          "chunks": len(chunks),
          "failed": [] if chunks else [{"source_name": source_name, "error": "文本过短或无有效内容"}],
          "model": embed_model,
          "provider": embed_provider,
      }


def list_documents(*, project_id: int) -> dict:
      """按 source_url 聚合素材,供素材库列表展示。"""
      pool = _require_pool()
      _ensure_documents_table(pool)
      with pool.connection() as conn:
          cur = conn.execute(
              """
              SELECT source_url,
                     COUNT(*)  AS chunk_count,
                     MIN(created_at) AS first_indexed_at,
                     MAX(created_at) AS last_indexed_at
              FROM documents
              WHERE project_id = %s
              GROUP BY source_url
              ORDER BY last_indexed_at DESC
              """,
              (project_id,),
          )
          rows = cur.fetchall()
      sources = [
          {
              "source_url": r[0],
              "chunk_count": int(r[1]),
              "first_indexed_at": r[2].isoformat() if r[2] else None,
              "last_indexed_at": r[3].isoformat() if r[3] else None,
          }
          for r in rows
      ]
      return {
          "project_id": project_id,
          "total_chunks": sum(s["chunk_count"] for s in sources),
          "sources": sources,
      }


def delete_source(*, project_id: int, source_url: str) -> dict:
      """删除某素材源的全部入库分块,返回删除行数。"""
      pool = _require_pool()
      _ensure_documents_table(pool)
      with pool.connection() as conn:
          cur = conn.execute(
              "DELETE FROM documents WHERE project_id = %s AND source_url = %s",
              (project_id, source_url),
          )
          deleted = cur.rowcount
      return {"source_url": source_url, "deleted": deleted}


def clear_sources(*, project_id: int) -> dict:
      """清空某项目的全部素材分块,返回删除行数。"""
      pool = _require_pool()
      _ensure_documents_table(pool)
      with pool.connection() as conn:
          cur = conn.execute(
              "DELETE FROM documents WHERE project_id = %s",
              (project_id,),
          )
          deleted = cur.rowcount
      return {"deleted": deleted}


def select_chunks(
    candidates: list[dict],
    *,
    top_k: int,
    min_similarity: float,
    mmr_lambda: float,
) -> tuple[list[dict], int, int]:
    """从候选里挑出最终进提示词的片段(相关性阈值 + MMR 去冗余)。

    两个问题都是"检索质量"的硬伤,而它们不会以报错的形式出现,只会让生成的内容跑偏:
    1) **阈值**:相似度很低的片段也照样进提示词,模型只能拿无关材料硬写 —— 这是内容
       幻觉的主要来源之一。低于 min_similarity 的一律丢掉。
    2) **去冗余(MMR)**:同一个页面相邻的分块彼此高度相似,Top-K 很容易被同一段内容占满,
       模型看到的是同一个意思重复 K 遍,而不是 K 个不同角度的依据。MMR 在
       "与问题相关"和"与已选片段不重复"之间取平衡:λ=1 退化为纯按相似度排序。

    返回 (选中的片段, 因阈值丢掉的条数, 因去冗余丢掉的条数)。纯函数,便于单测。
    """
    kept = [c for c in candidates if float(c.get("score", 0.0)) >= min_similarity]
    dropped_low = len(candidates) - len(kept)
    if len(kept) <= top_k:
        return kept[:top_k], dropped_low, 0

    def vec_of(item: dict) -> np.ndarray | None:
        raw = item.get("_embedding")
        if not raw:
            return None
        arr = np.asarray(raw, dtype=np.float64)
        return arr if arr.size else None

    selected: list[dict] = []
    remaining = list(kept)
    # 第一条按相似度直接取(MMR 的第一轮没有"已选集合"可比)
    remaining.sort(key=lambda c: float(c.get("score", 0.0)), reverse=True)
    selected.append(remaining.pop(0))

    while remaining and len(selected) < top_k:
        best_idx = 0
        best_value = None
        for idx, cand in enumerate(remaining):
            relevance = float(cand.get("score", 0.0))
            cand_vec = vec_of(cand)
            if cand_vec is None:
                # 没有向量(旧数据/降级路径)时退化为纯相关性排序,不假装做了去冗余
                value = relevance
            else:
                redundancy = 0.0
                for chosen in selected:
                    chosen_vec = vec_of(chosen)
                    if chosen_vec is None:
                        continue
                    denom = float(np.linalg.norm(cand_vec) * np.linalg.norm(chosen_vec))
                    if denom:
                        redundancy = max(redundancy, float(cand_vec @ chosen_vec / denom))
                value = mmr_lambda * relevance - (1.0 - mmr_lambda) * redundancy
            if best_value is None or value > best_value:
                best_value = value
                best_idx = idx
        selected.append(remaining.pop(best_idx))

    return selected, dropped_low, max(0, len(kept) - len(selected))


def search(*, project_id: int, query: str, top_k: int = 5) -> dict:
      """向量检索:候选召回 → 相关性阈值 → MMR 去冗余 → 返回最终片段。

      候选面比 top_k 宽(4 倍,上限 50):先窄召回再谈重排是没有意义的 ——
      重排只能从召回到的集合里挑。
      """
      top_k = max(1, min(top_k, 20))
      _ensure_documents_table(_require_pool())
      result = model_router.embed([query])
      query_emb = result.embeddings[0]

      candidate_k = min(max(top_k * 4, top_k), 50)
      rows: list[tuple] = []
      skipped_other_model = 0
      try:
          rows, skipped_other_model = _search_pgvector(project_id, query_emb, candidate_k, result.model)
          if not rows:
              rows, skipped_other_model = _search_numpy(project_id, query_emb, candidate_k, result.model)
      except Exception as e:
          logger.warning("pgvector search failed, fall back to numpy: %s", e)
          rows, skipped_other_model = _search_numpy(project_id, query_emb, candidate_k, result.model)

      candidates = [
          {
              "chunk": r[0],
              "source_url": r[1],
              "score": round(float(r[2]), 4),
              "_embedding": r[3],
          }
          for r in rows
      ]
      selected, dropped_low, dropped_redundant = select_chunks(
          candidates,
          top_k=top_k,
          min_similarity=settings.rag_min_similarity,
          mmr_lambda=settings.rag_mmr_lambda,
      )
      results = [
          {"chunk": c["chunk"], "source_url": c["source_url"], "score": c["score"]}
          for c in selected
      ]
      return {
          "results": results,
          "model": result.model,
          "provider": result.provider,
          "dim": result.dim,
          # 诊断信息要如实回传:用户需要能区分"库里本来就没有相关内容"和
          # "有内容但被阈值/去冗余筛掉了",否则只会觉得检索不好用却说不出哪里不对
          "candidates": len(candidates),
          "dropped_low_similarity": dropped_low,
          "dropped_redundant": dropped_redundant,
          "skipped_other_model": skipped_other_model,
          "min_similarity": settings.rag_min_similarity,
      }


def _search_pgvector(project_id: int, query_emb: list[float], limit: int, embed_model: str | None) -> tuple[list[tuple], int]:
      vec_str = _to_vector_str(query_emb)
      pool = _require_pool()
      # 只取"当前嵌入模型"写进去的分块:换过 embed 模型时,旧向量在另一个空间里,
      # 混在一起算余弦相似度得到的排序没有意义(而且不会报错,只会悄悄变差)
      where = "project_id = %s AND (embed_model = %s OR embed_model IS NULL)"
      with pool.connection() as conn:
          cur = conn.execute(
              f"""
              SELECT content_chunk, source_url, 1 - (embedding_vec <=> %s::vector), embedding
              FROM documents
              WHERE {where}
              ORDER BY embedding_vec <=> %s::vector
              LIMIT %s
              """,
              (vec_str, project_id, embed_model, vec_str, limit),
          )
          rows = [(row[0], row[1], row[2], row[3]) for row in cur.fetchall()]
          other = conn.execute(
              "SELECT COUNT(*) FROM documents WHERE project_id = %s AND embed_model IS NOT NULL AND embed_model <> %s",
              (project_id, embed_model),
          ).fetchone()[0]
      return rows, int(other or 0)


def _search_numpy(project_id: int, query_emb: list[float], limit: int, embed_model: str | None) -> tuple[list[tuple], int]:
      pool = _require_pool()
      with pool.connection() as conn:
          cur = conn.execute(
              "SELECT content_chunk, source_url, embedding, embed_model FROM documents "
              "WHERE project_id = %s AND (embed_model = %s OR embed_model IS NULL)",
              (project_id, embed_model),
          )
          rows = cur.fetchall()
          other = conn.execute(
              "SELECT COUNT(*) FROM documents WHERE project_id = %s AND embed_model IS NOT NULL AND embed_model <> %s",
              (project_id, embed_model),
          ).fetchone()[0]
      if not rows:
          return [], int(other or 0)

      q = np.asarray(query_emb, dtype=np.float64)
      scored: list[tuple] = []
      for row in rows:
          emb = row[2]
          if not emb:
              continue
          e = np.asarray(emb, dtype=np.float64)
          denom = np.linalg.norm(q) * np.linalg.norm(e)
          sim = float(q @ e / denom) if denom else 0.0
          scored.append((sim, row[0], row[1], emb))
      scored.sort(key=lambda t: t[0], reverse=True)
      return [(c, u, s, e) for s, c, u, e in scored[:limit]], int(other or 0)