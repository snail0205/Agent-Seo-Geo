import logging
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from . import model_router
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