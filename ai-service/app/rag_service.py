import logging
import re
from html import unescape

import httpx
import numpy as np
from bs4 import BeautifulSoup

from . import model_router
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
          with httpx.Client(timeout=settings.llm_timeout_seconds, headers=_HEADERS,
                            follow_redirects=True) as client:
              resp = client.get(url)
              resp.raise_for_status()
              html = resp.text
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

          all_embeddings: list[list[float]] = []
          for i in range(0, len(chunks), _EMBED_BATCH):
              batch = chunks[i:i + _EMBED_BATCH]
              result = model_router.embed(batch)
              all_embeddings.extend(result.embeddings)
              embed_model = result.model
              embed_provider = result.provider

          pool = _require_pool()
          has_vec = _has_vector_column(pool)
          with pool.connection() as conn:
              for idx, (chunk, emb) in enumerate(zip(chunks, all_embeddings)):
                  metadata = {"chunk_index": idx, "chunk_count": len(chunks)}
                  if has_vec:
                      conn.execute(
                          """
                          INSERT INTO documents
                              (project_id, source_url, content_chunk, embedding, embedding_vec, metadata_json)
                          VALUES (%s, %s, %s, %s, %s::vector, %s)
                          """,
                          (project_id, url, chunk, emb, _to_vector_str(emb), metadata),
                      )
                  else:
                      conn.execute(
                          """
                          INSERT INTO documents
                              (project_id, source_url, content_chunk, embedding, metadata_json)
                          VALUES (%s, %s, %s, %s, %s)
                          """,
                          (project_id, url, chunk, emb, metadata),
                      )
          total_chunks += len(chunks)

      return {
          "urls": len(urls),
          "indexed_urls": len(urls) - len(failed),
          "chunks": total_chunks,
          "failed": failed,
          "model": embed_model,
          "provider": embed_provider,
      }


def search(*, project_id: int, query: str, top_k: int = 5) -> dict:
      """向量检索;优先 pgvector,异常或空结果时用 numpy 对 JSONB 向量兜底。"""
      top_k = max(1, min(top_k, 20))
      result = model_router.embed([query])
      query_emb = result.embeddings[0]

      rows: list[tuple] = []
      try:
          rows = _search_pgvector(project_id, query_emb, top_k)
          if not rows:
              rows = _search_numpy(project_id, query_emb, top_k)
      except Exception as e:
          logger.warning("pgvector search failed, fall back to numpy: %s", e)
          rows = _search_numpy(project_id, query_emb, top_k)

      results = [
          {
              "chunk": r[0],
              "source_url": r[1],
              "score": round(float(r[2]), 4),
              "metadata": r[3],
          }
          for r in rows
      ]
      return {"results": results, "model": result.model, "provider": result.provider, "dim": result.dim}


def _search_pgvector(project_id: int, query_emb: list[float], top_k: int) -> list[tuple]:
      vec_str = _to_vector_str(query_emb)
      pool = _require_pool()
      with pool.connection() as conn:
          cur = conn.execute(
              """
              SELECT content_chunk, source_url, 1 - (embedding_vec <=> %s::vector), metadata_json
              FROM documents
              WHERE project_id = %s
              ORDER BY embedding_vec <=> %s::vector
              LIMIT %s
              """,
              (vec_str, project_id, vec_str, top_k),
          )
          return [(row[0], row[1], row[2], row[3]) for row in cur.fetchall()]


def _search_numpy(project_id: int, query_emb: list[float], top_k: int) -> list[tuple]:
      pool = _require_pool()
      with pool.connection() as conn:
          cur = conn.execute(
              "SELECT content_chunk, source_url, embedding, metadata_json FROM documents WHERE project_id = %s",
              (project_id,),
          )
          rows = cur.fetchall()
      if not rows:
          return []

      q = np.asarray(query_emb, dtype=np.float64)
      scored: list[tuple] = []
      for row in rows:
          emb = row[2]
          if not emb:
              continue
          e = np.asarray(emb, dtype=np.float64)
          denom = np.linalg.norm(q) * np.linalg.norm(e)
          sim = float(q @ e / denom) if denom else 0.0
          scored.append((sim, row[0], row[1], row[3]))
      scored.sort(key=lambda t: t[0], reverse=True)
      return [(c, u, s, m) for s, c, u, m in scored[:top_k]]