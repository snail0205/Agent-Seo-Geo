import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from . import audit_service, content_service, keyword_service, model_router, rag_service, task
from .config import settings
from .db import close_pool, init_pool
from .errors import ApiError

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger(__name__)


# ---------- 请求模型 ----------

class ChatMessage(BaseModel):
      role: str = "user"
      content: str


class ChatRequest(BaseModel):
      messages: list[ChatMessage] = Field(min_length=1)
      model: str | None = None
      provider: str | None = None
      temperature: float | None = None
      max_tokens: int | None = None


class EmbedRequest(BaseModel):
      texts: list[str] = Field(min_length=1)
      model: str | None = None
      provider: str | None = None


class KeywordExpandRequest(BaseModel):
      seed: str = Field(min_length=1)
      count: int = 10

class KeywordAnalyzeRequest(BaseModel):
      keywords: list[dict] = Field(min_length=1)

class RagIndexRequest(BaseModel):
      project_id: int
      urls: list[str] = Field(min_length=1)


class RagSearchRequest(BaseModel):
      project_id: int
      query: str = Field(min_length=1)
      top_k: int = 5


class OutlineRequest(BaseModel):
      keyword: str = Field(min_length=1)
      intent: str | None = None
      context_chunks: list[dict] = Field(default_factory=list)


class ArticleRequest(BaseModel):
      keyword: str = Field(min_length=1)
      outline: dict
      context_chunks: list[dict] = Field(default_factory=list)
      provider: str | None = None
      model: str | None = None


class AuditRequest(BaseModel):
      html: str = Field(min_length=1)
      url: str | None = None
      keyword: str | None = None


class RewriteRequest(BaseModel):
      html: str = Field(min_length=1)
      url: str | None = None
      keyword: str | None = None

class GeoEnhanceRequest(BaseModel):
      html: str = Field(min_length=1)
      url: str | None = None
      keyword: str | None = None
      provider: str | None = None
      model: str | None = None


  # ---------- 统一响应包装（status / trace_id / duration_ms / data / error） ----------
def _duration_ms(request: Request) -> int:
      start = getattr(request.state, "start_ts", None)
      return int((time.perf_counter() - start) * 1000) if start else 0


def resp_ok(request: Request, data: dict) -> dict:
      return {
          "status": "success",
          "trace_id": getattr(request.state, "trace_id", ""),
          "duration_ms": _duration_ms(request),
          "data": data,
          "error": None,
      }


def resp_error(request: Request, message: str, code: str = "api_error") -> dict:
      return {
          "status": "error",
          "trace_id": getattr(request.state, "trace_id", ""),
          "duration_ms": _duration_ms(request),
          "data": None,
          "error": {"code": code, "message": message},
      }


  # ---------- 服务间鉴权 ----------

def require_internal_token(x_internal_token: str = Header(default="")) -> None:
      if settings.internal_api_token and x_internal_token != settings.internal_api_token:
          raise ApiError("未授权：X-Internal-Token 缺失或不匹配", status_code=401, code="unauthorized")


  # ---------- 生命周期 ----------
@asynccontextmanager
async def lifespan(_app: FastAPI):
      init_pool()
      yield
      close_pool()


app = FastAPI(title=settings.app_name, lifespan=lifespan)


@app.middleware("http")
async def trace_middleware(request: Request, call_next):
      request.state.trace_id = uuid.uuid4().hex[:16]
      request.state.start_ts = time.perf_counter()
      response = await call_next(request)
      response.headers["X-Trace-Id"] = request.state.trace_id
      return response


  # ---------- 异常处理 ----------

@app.exception_handler(ApiError)
async def api_error_handler(request: Request, exc: ApiError):
      return JSONResponse(status_code=exc.status_code, content=resp_error(request, exc.message, exc.code))


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
      errors = exc.errors()
      first = errors[0] if errors else {}
      loc = ".".join(str(x) for x in first.get("loc", []) if x not in ("body", "query", "path"))
      msg = f"参数校验失败: {loc} {first.get('msg', '')}".strip()
      return JSONResponse(status_code=422, content=resp_error(request, msg, "validation_error"))


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception):
      logger.exception("unhandled error (trace_id=%s)", getattr(request.state, "trace_id", ""))
      return JSONResponse(status_code=500, content=resp_error(request, "服务内部错误", "internal_error"))


# ---------- 任务可观测性 ----------
def _run_task(request: Request, task_type: str, project_id: int | None, input_summary: dict, fn):
      """记录 ai_tasks 可观测性并执行任务;数据库不可用时不影响主流程。"""
      task_id = task.create_task(
          task_type,
          project_id=project_id,
          trace_id=request.state.trace_id,
          input_json=input_summary,
      )
      start = time.perf_counter()
      try:
          data = fn()
      except Exception as e:
          task.update_task(
              task_id,
              status="failed",
              error_message=str(e),
              duration_ms=int((time.perf_counter() - start) * 1000),
          )
          raise
      task.update_task(
          task_id,
          status="completed",
          stage="done",
          output_json=data,
          model_provider=data.get("provider"),
          model_name=data.get("model"),
          duration_ms=int((time.perf_counter() - start) * 1000),
      )
      return data


  # ---------- 路由 ----------
@app.get("/healthz")
def healthz():
      return {"status": "ok", "service": settings.app_name}


@app.post("/models/chat", dependencies=[Depends(require_internal_token)])
def models_chat(body: ChatRequest, request: Request):
      result = model_router.chat(
          messages=[m.model_dump() for m in body.messages],
          model=body.model,
          provider=body.provider,
          temperature=body.temperature,
          max_tokens=body.max_tokens,
      )
      return resp_ok(request, {
          "content": result.content,
          "provider": result.provider,
          "model": result.model,
          "latency_ms": result.latency_ms,
      })


@app.post("/models/embed", dependencies=[Depends(require_internal_token)])
def models_embed(body: EmbedRequest, request: Request):
      result = model_router.embed(texts=body.texts, model=body.model, provider=body.provider)
      return resp_ok(request, {
          "provider": result.provider,
          "model": result.model,
          "dim": result.dim,
          "latency_ms": result.latency_ms,
          "embeddings": result.embeddings,
      })


@app.post("/keywords/expand", dependencies=[Depends(require_internal_token)])
def keywords_expand(body: KeywordExpandRequest, request: Request):
      return resp_ok(request, _run_task(
          request,
          "keyword_research",
          None,
          {"seed": body.seed, "count": body.count},
          lambda: keyword_service.expand(seed=body.seed, count=body.count),
      ))

@app.post("/keywords/analyze", dependencies=[Depends(require_internal_token)])
def keywords_analyze(body: KeywordAnalyzeRequest, request: Request):
      items = [
            {"keyword": str(k.get("keyword")), "intent": k.get("intent")}
            for k in body.keywords if k.get("keyword")
        ]
      return resp_ok(request, _run_task(
            request,
            "keyword_analyze",
            None,
            {"keyword_count": len(items)},
            lambda: keyword_service.analyze(keywords=items),
        ))


@app.post("/rag/index", dependencies=[Depends(require_internal_token)])
def rag_index(body: RagIndexRequest, request: Request):
      return resp_ok(request, _run_task(
          request,
          "rag_index",
          body.project_id,
          {"project_id": body.project_id, "urls": body.urls},
          lambda: rag_service.index_urls(project_id=body.project_id, urls=body.urls),
      ))


@app.post("/rag/search", dependencies=[Depends(require_internal_token)])
def rag_search(body: RagSearchRequest, request: Request):
      return resp_ok(request, _run_task(
          request,
          "rag_search",
          body.project_id,
          {"project_id": body.project_id, "query": body.query, "top_k": body.top_k},
          lambda: rag_service.search(project_id=body.project_id, query=body.query, top_k=body.top_k),
      ))

@app.get("/rag/list", dependencies=[Depends(require_internal_token)])
def rag_list(project_id: int, request: Request):
      return resp_ok(request, rag_service.list_documents(project_id=project_id))


@app.post("/generate/outline", dependencies=[Depends(require_internal_token)])
def generate_outline(body: OutlineRequest, request: Request):
      return resp_ok(request, _run_task(
          request,
          "outline_generate",
          None,
          {"keyword": body.keyword, "intent": body.intent, "context_chunks": len(body.context_chunks)},
          lambda: content_service.generate_outline(
              keyword=body.keyword,
              intent=body.intent,
              context_chunks=body.context_chunks,
          ),
      ))


@app.post("/generate/article", dependencies=[Depends(require_internal_token)])
def generate_article(body: ArticleRequest, request: Request):
      return resp_ok(request, _run_task(
          request,
          "article_generate",
          None,
          {"keyword": body.keyword, "sections": len(body.outline.get("sections", [])),
           "context_chunks": len(body.context_chunks), "provider": body.provider, "model": body.model,}, 
          lambda: content_service.generate_article(
              keyword=body.keyword,
              outline=body.outline,
              context_chunks=body.context_chunks,
              provider=body.provider,
              model=body.model,
          ),
      ))


@app.post("/audit/page", dependencies=[Depends(require_internal_token)])
def audit_page(body: AuditRequest, request: Request):
      return resp_ok(request, _run_task(
          request,
          "page_audit",
          None,
          {"url": body.url, "keyword": body.keyword, "html_chars": len(body.html)},
          lambda: audit_service.audit_html(html=body.html, url=body.url, keyword=body.keyword),
      ))


@app.post("/audit/rewrite", dependencies=[Depends(require_internal_token)])
def audit_rewrite(body: RewriteRequest, request: Request):
      return resp_ok(request, _run_task(
          request,
          "audit_rewrite",
          None,
          {"url": body.url, "keyword": body.keyword, "html_chars": len(body.html)},
          lambda: audit_service.generate_rewrite_suggestions(
              html=body.html,
              url=body.url,
              keyword=body.keyword,
          ),
      ))

@app.post("/generate/geo-enhance", dependencies=[Depends(require_internal_token)])
def geo_enhance(body: GeoEnhanceRequest, request: Request):
        return resp_ok(request, _run_task(
            request,
            "geo_enhance",
            None,
            {"url": body.url, "keyword": body.keyword, "html_chars": len(body.html),
             "provider": body.provider, "model": body.model},
            lambda: content_service.enhance_geo(
                html=body.html,
                url=body.url,
                keyword=body.keyword,
                provider=body.provider,
                model=body.model,
            ),
        ))
