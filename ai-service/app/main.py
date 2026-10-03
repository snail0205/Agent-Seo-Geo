import hmac
import logging
import re
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, Header, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from starlette.exceptions import HTTPException as StarletteHTTPException
from . import audit_service, competitor_service, content_service, keyword_service, model_router, rag_service, serp_service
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


class RagIndexTextRequest(BaseModel):
      project_id: int
      source_name: str = Field(min_length=1, max_length=200)
      text: str = Field(min_length=20)


class RagDeleteSourceRequest(BaseModel):
      project_id: int
      source_url: str = Field(min_length=1, max_length=2048)


class RagClearRequest(BaseModel):
      project_id: int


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
      staged: bool = False   # PRD 7.2: 分阶段逐段生成

class StageRegenRequest(BaseModel):
      keyword: str = Field(min_length=1)
      outline: dict
      stage_key: str = Field(min_length=1)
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

class CompetitorAnalyzeRequest(BaseModel):
      html: str = Field(min_length=1)
      url: str | None = None
      keyword: str | None = None


class CompetitorGapRequest(BaseModel):
      own_html: str = Field(min_length=1)
      own_url: str | None = None
      keyword: str | None = None
      competitors: list[dict] = Field(min_length=1)   # 已分析竞品的 {domain/url/result_json}


class SerpSearchRequest(BaseModel):
      query: str = Field(min_length=1)
      limit: int = 10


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
      expected = (settings.internal_api_token or "").strip()
      if not expected:
          # fail-closed:未配置令牌时**不能**跳过校验。此前写成
          # `if settings.internal_api_token and ...`,只要环境变量是空串,
          # 判断就整体短路 —— 20 个内部端点对任何能连到 8000 端口的人开放,
          # 而 PRD 11 明确要求「内部接口需要服务级鉴权」。
          # 与 secret-box.ts「缺密钥则拒绝写明文」同一种取舍:宁可不可用,不可不安全。
          raise ApiError(
              "服务未配置 INTERNAL_API_TOKEN,已拒绝该请求(请配置后重启 ai-service)",
              status_code=503,
              code="misconfigured",
          )
      # 恒定时间比较:普通 != 会因为提前返回而泄露前缀匹配长度
      if not hmac.compare_digest(x_internal_token, expected):
          raise ApiError("未授权：X-Internal-Token 缺失或不匹配", status_code=401, code="unauthorized")


  # ---------- 生命周期 ----------
@asynccontextmanager
async def lifespan(_app: FastAPI):
      init_pool()
      yield
      close_pool()


app = FastAPI(
      title=settings.app_name,
      lifespan=lifespan,
      # 这是**内部服务**:/docs、/redoc、/openapi.json 会完整列出 20 个内部端点与
      # 参数结构,对排查有帮助但没必要默认对外。默认关闭,本地要看再开。
      docs_url="/docs" if settings.ai_docs_enabled else None,
      redoc_url=None,
      openapi_url="/openapi.json" if settings.ai_docs_enabled else None,
)


@app.middleware("http")
async def trace_middleware(request: Request, call_next):
      # 沿用调用方(NestJS 网关)传来的 trace_id,才能把「网关 → AI 服务 → Ollama」
      # 串成一条链路。此前无条件新建,于是同一个用户请求在两侧日志里是两个互不
      # 相关的 id,ai_tasks.trace_id 也关联不上任何 FastAPI 日志(PRD 11/14)。
      incoming = (request.headers.get("x-trace-id") or "").strip()
      if incoming and re.fullmatch(r"[A-Za-z0-9_-]{8,64}", incoming):
          request.state.trace_id = incoming
      else:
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


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(request: Request, exc: StarletteHTTPException):
      """404/405 等 Starlette 自己抛的异常也要套同一层信封。

      否则它们会返回 {"detail": "Not Found"} —— 缺 status/trace_id/duration_ms/data/error。
      NestJS 的 AiClientService 判定逻辑是「>=500 换实例,否则看 data.status === 'error'」,
      一个 404 会落在两者之间:既不换实例、又取不到 data,表现为"成功但没数据",
      比直接报错更难排查(PRD 10.2 要求所有接口返回统一字段)。
      """
      detail = exc.detail if isinstance(exc.detail, str) else "请求无法处理"
      return JSONResponse(
          status_code=exc.status_code,
          content=resp_error(request, f"{exc.status_code} {detail}", "http_error"),
      )


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception):
      logger.exception("unhandled error (trace_id=%s)", getattr(request.state, "trace_id", ""))
      return JSONResponse(status_code=500, content=resp_error(request, "服务内部错误", "internal_error"))


# ---------- 任务执行(ai_tasks 由 NestJS 网关统一写入,避免重复落库) ----------
def _run(fn):
      """执行 AI 任务。任务可观测性记录归 NestJS 网关;此处仅在响应中合并
      模型回退观测信息(PRD 11: 回退次数 / 回退来源与去向)。"""
      data = fn()
      info = model_router.fallback_info()
      if info.get("count"):
          data = {
              **data,
              "fallback_count": info["count"],
              "fallback_from": info.get("from"),
              "fallback_to": info.get("to"),
              "fallback_to_model": info.get("to_model"),
          }
      return data


  # ---------- 路由 ----------
@app.get("/healthz")
def healthz():
      # 依赖熔断状态一起暴露:SearXNG 挂了是"降级运行"而不是"服务挂了",
      # 运维需要能一眼看出当前处于哪种状态(PRD 11 可观测性)。
      return {
          "status": "ok",
          "service": settings.app_name,
          "dependencies": {"serp_breaker": serp_service.breaker_state()},
      }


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
      return resp_ok(request, _run(
          lambda: keyword_service.expand(seed=body.seed, count=body.count),
      ))

@app.post("/keywords/analyze", dependencies=[Depends(require_internal_token)])
def keywords_analyze(body: KeywordAnalyzeRequest, request: Request):
      items = [
            {"keyword": str(k.get("keyword")), "intent": k.get("intent")}
            for k in body.keywords if k.get("keyword")
        ]
      return resp_ok(request, _run(
            lambda: keyword_service.analyze(keywords=items),
        ))


@app.post("/serp/search", dependencies=[Depends(require_internal_token)])
def serp_search(body: SerpSearchRequest, request: Request):
      return resp_ok(request, _run(
          lambda: _serp_search_payload(query=body.query, limit=body.limit),
      ))


def _serp_search_payload(*, query: str, limit: int) -> dict:
      """SearXNG 不可用时也返回 200 + serp_status='unavailable'。

      本端点是「用户主动发起的一次搜索」,但那不等于服务异常:开发期没起 SearXNG
      是常态,前端需要的是可渲染的降级态(serp_message 直接展示)而不是
      AiClientService.post 抛出的 BadGatewayException。故这里吞掉不可用错误,
      只有调用方参数错误(query 为空)才 400。
      """
      q = (query or "").strip()
      if not q:
          raise ApiError("query 不能为空", status_code=400, code="bad_query")
      context, status, message = serp_service.safe_search(q, limit=limit)
      if context is None:
          return {
              "query": q,
              "serp_status": status,
              "serp_message": message,
              "count": 0,
              "results": [],
              "suggestions": [],
              "answers": [],
              "terms": [],
          }
      return {**context, "serp_status": status, "serp_message": message}


@app.post("/rag/index", dependencies=[Depends(require_internal_token)])
def rag_index(body: RagIndexRequest, request: Request):
      return resp_ok(request, _run(
          lambda: rag_service.index_urls(project_id=body.project_id, urls=body.urls),
      ))


@app.post("/rag/index-text", dependencies=[Depends(require_internal_token)])
def rag_index_text(body: RagIndexTextRequest, request: Request):
      return resp_ok(request, _run(
          lambda: rag_service.index_text(
              project_id=body.project_id,
              source_name=body.source_name,
              text=body.text,
          ),
      ))


@app.post("/rag/delete-source", dependencies=[Depends(require_internal_token)])
def rag_delete_source(body: RagDeleteSourceRequest, request: Request):
      return resp_ok(request, _run(
          lambda: rag_service.delete_source(
              project_id=body.project_id,
              source_url=body.source_url,
          ),
      ))


@app.post("/rag/clear", dependencies=[Depends(require_internal_token)])
def rag_clear(body: RagClearRequest, request: Request):
      return resp_ok(request, _run(
          lambda: rag_service.clear_sources(project_id=body.project_id),
      ))


@app.post("/rag/search", dependencies=[Depends(require_internal_token)])
def rag_search(body: RagSearchRequest, request: Request):
      return resp_ok(request, _run(
          lambda: rag_service.search(project_id=body.project_id, query=body.query, top_k=body.top_k),
      ))

@app.get("/rag/list", dependencies=[Depends(require_internal_token)])
def rag_list(project_id: int, request: Request):
      return resp_ok(request, rag_service.list_documents(project_id=project_id))


@app.post("/generate/outline", dependencies=[Depends(require_internal_token)])
def generate_outline(body: OutlineRequest, request: Request):
      return resp_ok(request, _run(
          lambda: content_service.generate_outline(
              keyword=body.keyword,
              intent=body.intent,
              context_chunks=body.context_chunks,
          ),
      ))


@app.post("/generate/article", dependencies=[Depends(require_internal_token)])
def generate_article(body: ArticleRequest, request: Request):
      if body.staged:
            return resp_ok(request, _run(
                lambda: content_service.generate_article_staged(
                    keyword=body.keyword,
                    outline=body.outline,
                    context_chunks=body.context_chunks,
                    provider=body.provider,
                    model=body.model,
                ),
            ))
      return resp_ok(request, _run(
          lambda: content_service.generate_article(
              keyword=body.keyword,
              outline=body.outline,
              context_chunks=body.context_chunks,
              provider=body.provider,
              model=body.model,
          ),
      ))


@app.post("/generate/stage-regen", dependencies=[Depends(require_internal_token)])
def stage_regen(body: StageRegenRequest, request: Request):
      """单段重新生成(PRD 8.1):按 stage_key 重建 plan,只重写该段正文。"""
      return resp_ok(request, _run(
          lambda: content_service.generate_stage(
              keyword=body.keyword,
              outline=body.outline,
              stage_key=body.stage_key,
              context_chunks=body.context_chunks,
              provider=body.provider,
              model=body.model,
          ),
      ))


@app.post("/audit/page", dependencies=[Depends(require_internal_token)])
def audit_page(body: AuditRequest, request: Request):
      return resp_ok(request, _run(
          lambda: audit_service.audit_html(html=body.html, url=body.url, keyword=body.keyword),
      ))


@app.post("/audit/rewrite", dependencies=[Depends(require_internal_token)])
def audit_rewrite(body: RewriteRequest, request: Request):
      return resp_ok(request, _run(
          lambda: audit_service.generate_rewrite_suggestions(
              html=body.html,
              url=body.url,
              keyword=body.keyword,
          ),
      ))

@app.post("/generate/geo-enhance", dependencies=[Depends(require_internal_token)])
def geo_enhance(body: GeoEnhanceRequest, request: Request):
        return resp_ok(request, _run(
            lambda: content_service.enhance_geo(
                html=body.html,
                url=body.url,
                keyword=body.keyword,
                provider=body.provider,
                model=body.model,
            ),
        ))


@app.post("/competitor/analyze", dependencies=[Depends(require_internal_token)])
def competitor_analyze(body: CompetitorAnalyzeRequest, request: Request):
      """竞品页面结构提取(纯规则,不调用模型)。抓取由 NestJS 侧完成。"""
      return resp_ok(request, _run(
          lambda: competitor_service.analyze_page(html=body.html, url=body.url, keyword=body.keyword),
      ))


@app.post("/competitor/gap", dependencies=[Depends(require_internal_token)])
def competitor_gap(body: CompetitorGapRequest, request: Request):
      """自有页面 vs 竞品的内容缺口分析(确定性对比 + 模型建议,模型失败可降级)。"""
      def _gap() -> dict:
          own = competitor_service.analyze_page(
              html=body.own_html, url=body.own_url, keyword=body.keyword,
          )
          return competitor_service.gap_analysis(
              own=own, rivals=body.competitors, keyword=body.keyword,
          )

      return resp_ok(request, _run(_gap))
