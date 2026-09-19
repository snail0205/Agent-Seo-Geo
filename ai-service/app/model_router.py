import contextvars
import logging
import time
from dataclasses import dataclass, field
import httpx
from .config import settings
from .db import DbUnavailableError, get_default_model, get_model
from .errors import ApiError, ModelNotFoundError, ModelUnavailableError


logger = logging.getLogger(__name__)

#提示文本：Ollama 未拉取模型时的明确指引
MODEL_MISSING_HINT = (
    "本地模型不可用：请先执行 `ollama pull {model}`,"
    "或在模型配置中心切换/配置其它 Provider(需 base_url / api_key)。"
)

#瞬时错误(超时 / 连接中断 / 读取失败)可重试
_RETRIABLE = (httpx.TimeoutException, httpx.ConnectError, httpx.ReadError)

# OpenAI 兼容接口的默认 base_url
_OPENAI_COMPATIBLE_BASE = {
    "openai": "https://api.openai.com/v1",
    "openrouter": "https://openrouter.ai/api/v1",
    "deepseek": "https://api.deepseek.com",
    "qwen": "https://dashscope.aliyuncs.com/compatible-mode/v1",
}

@dataclass
class ChatResult:
    content: str
    provider: str
    model: str
    latency_ms: int
    extra: dict = field(default_factory=dict)

@dataclass
class EmbedResult:
    embeddings: list[list[float]]
    dim: int
    provider: str
    model: str
    latency_ms: int

def _coalesce(*values):
    for v in values:
        if v is not None:
            return v
    return None


#单请求内的模型回退观测(contextvars 隔离并发请求)
_fallback_info: contextvars.ContextVar[dict] = contextvars.ContextVar("model_fallback_info", default={})


def _record_fallback(from_provider: str, to_provider: str, to_model: str) -> None:
    info = dict(_fallback_info.get())
    info["count"] = info.get("count", 0) + 1
    info["from"] = from_provider
    info["to"] = to_provider
    info["to_model"] = to_model
    _fallback_info.set(info)


def fallback_info() -> dict:
    return dict(_fallback_info.get())


#模型配置解析
def _env_config(capability: str, model: str | None) -> dict:
    if capability == "embed":
        return {
            "provider": "ollama",
            "model_name": model or settings.default_embed_model,
            "base_url": settings.ollama_base_url,
            "api_key": None,
            "temperature": 0.0,
            "max_tokens": 512,
        }
    return {
        "provider": "ollama",
        "model_name": model or settings.default_chat_model,
        "base_url": settings.ollama_base_url,
        "api_key": None,
        "temperature": settings.default_chat_temperature,
        "max_tokens": settings.default_chat_max_tokens,
}
def _resolve_config(capability: str, provider: str | None, model: str | None) -> dict:
      """解析本次调用使用的模型配置。
      优先级：显式 provider+model(DB)> provider 默认(DB)> capability 默认(DB)> 环境变量兜底。
      数据库不可用时自动降级为环境变量默认，保证本地开发可运行。
      """
      try:
          if provider and model:
              cfg = get_model(provider, model)
              if cfg is None:
                  if provider == "ollama":
                      cfg = _env_config(capability, model)
                  else:
                      raise ModelNotFoundError(
                          f"模型 {provider}/{model} 未在模型配置中心启用，"
                          "请先在 model_configs 中配置 base_url / api_key。"
                      )
          elif provider:
              cfg = get_default_model(capability, provider=provider)
              if cfg is None and provider == "ollama":
                  cfg = _env_config(capability, model)
              elif cfg is None:
                  raise ModelNotFoundError(
                      f"Provider '{provider}' 下没有启用且默认为 {capability} 的模型。"
                  )
          else:
              cfg = get_default_model(capability)
      except DbUnavailableError:
          logger.warning("database unavailable, fall back to env config (capability=%s)", capability)
          cfg = None

      return cfg if cfg is not None else _env_config(capability, model)

 # ---------- 重试 ----------
def _with_retry(fn, *, retries: int):
    for attempt in range(retries + 1):
        try:
            return fn()
        except _RETRIABLE as e:
            if attempt >= retries:
                raise ModelUnavailableError(f"模型连接异常，重试 {retries} 次后仍失败: {e}") from e
            logger.warning("瞬时错误，第 %s/%s 次重试: %s", attempt + 1, retries, e)
            time.sleep(0.5)

# ---------- 回退(PRD 8.3: Ollama 不可用时切换外部 LLM Provider) ----------
def _try_fallback(capability: str, primary_provider: str, call_fn) -> tuple | None:
    """主模型失败后尝试切换到兜底 Provider;成功返回 (content, provider, model),否则返回 None。
    仅对 ollama 本地推理层启用,避免外部 Provider 自身失败时无限回退。
    """
    fb_provider = settings.fallback_llm_provider
    if primary_provider != "ollama" or not fb_provider:
        return None
    try:
        fb_cfg = get_default_model(capability, provider=fb_provider)
    except DbUnavailableError:
        logger.warning("回退查询跳过:数据库不可用(primary=%s)", primary_provider)
        return None
    if not fb_cfg:
        logger.warning("兜底 Provider %s 未配置 %s 模型,保持原始错误", fb_provider, capability)
        return None
    fb_model = fb_cfg["model_name"]
    try:
        content = _with_retry(lambda: call_fn(fb_cfg), retries=settings.llm_max_retries)
    except (ModelNotFoundError, ModelUnavailableError, httpx.HTTPError) as e:
        logger.warning("回退模型 %s/%s 调用失败,放弃回退: %s", fb_provider, fb_model, e)
        return None
    except Exception as e:
        logger.warning("回退模型 %s/%s 意外失败,放弃回退: %s", fb_provider, fb_model, e)
        return None
    logger.warning("模型回退 %s → %s/%s", primary_provider, fb_provider, fb_model)
    _record_fallback(primary_provider, fb_provider, fb_model)
    return content, fb_provider, fb_model


# ---------- Provider 实际调用 ----------
def _chat_ollama(base_url: str, model: str, messages, temperature, max_tokens,
                 timings: dict | None = None) -> str:
    url = f"{base_url}/api/chat"
    payload = {
        "model": model,
        "messages": messages,
        "stream": False,
        # qwen3 等推理模型默认把 token 预算耗在 thinking 上、content 为空;
        # 顶层 think=false 让模型直接产出正文(经实测 qwen3.5:0.8b 必须放顶层,options 里无效)。
        "think": False,
        # 默认 5 分钟就会卸载模型,空闲后的下一次调用要重新加载(实测冷启动 ~9s vs 热 ~6s)
        "keep_alive": settings.ollama_keep_alive,
        "options": {"temperature": temperature, "num_predict": max_tokens},
      }
    with httpx.Client(timeout=settings.llm_timeout_seconds) as client:
        resp = client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
    content = data.get("message", {}).get("content")
    # Ollama 自带分段时间(纳秒),接出来才能区分「加载慢」还是「生成慢」——
    # 之前只有总耗时,长尾到底是模型加载还是 token 生成全靠猜
    if timings is not None:
        timings.update(_ollama_timings(data))
    if not content:
        raise ModelUnavailableError(f"Ollama 返回了空内容(model={model})")
    return content


def _ollama_timings(data: dict) -> dict:
    """把 Ollama 响应里的纳秒计时折算成毫秒,并保留 token 计数。"""

    def ms(key: str) -> int | None:
        v = data.get(key)
        return None if v is None else int(v / 1_000_000)

    return {
        "load_ms": ms("load_duration"),
        "prompt_tokens": data.get("prompt_eval_count"),
        "prompt_ms": ms("prompt_eval_duration"),
        "eval_tokens": data.get("eval_count"),
        "eval_ms": ms("eval_duration"),
        "total_ms": ms("total_duration"),
    }

def _chat_openai_compatible(base_url, model, messages, temperature, max_tokens, api_key, provider) -> str:
      base_url = (base_url or "").rstrip("/") or _OPENAI_COMPATIBLE_BASE.get(provider, "")
      if not base_url:
          raise ModelUnavailableError(f"Provider '{provider}' 未配置 base_url")
      if not api_key:
          raise ModelUnavailableError(f"Provider '{provider}' 需要 api_key(模型配置中心未填写)")
      url = f"{base_url}/chat/completions"
      headers = {"Authorization": f"Bearer {api_key}"}
      payload = {
          "model": model,
          "messages": messages,
          "temperature": temperature,
          "max_tokens": max_tokens,
      }
      with httpx.Client(timeout=settings.llm_timeout_seconds) as client:
          resp = client.post(url, json=payload, headers=headers)
          resp.raise_for_status()
          data = resp.json()
      try:
          return data["choices"][0]["message"]["content"]
      except (KeyError, IndexError, TypeError) as e:
          raise ModelUnavailableError(f"OpenAI 兼容接口返回结构异常: {str(data)[:300]}") from e


def _embed_ollama(base_url, model, texts) -> list[list[float]]:
      url = f"{base_url}/api/embed"
      payload = {"model": model, "input": texts, "keep_alive": settings.ollama_keep_alive}
      with httpx.Client(timeout=settings.llm_timeout_seconds) as client:
          resp = client.post(url, json=payload)
          resp.raise_for_status()
          data = resp.json()
      embeddings = data.get("embeddings")
      if not embeddings:
          raise ModelUnavailableError(f"Ollama 未返回向量(model={model})")
      return embeddings


def _embed_openai_compatible(base_url, model, texts, api_key, provider) -> list[list[float]]:
      base_url = (base_url or "").rstrip("/") or _OPENAI_COMPATIBLE_BASE.get(provider, "")
      if not base_url:
          raise ModelUnavailableError(f"Provider '{provider}' 未配置 base_url")
      if not api_key:
          raise ModelUnavailableError(f"Provider '{provider}' 需要 api_key(模型配置中心未填写)")
      url = f"{base_url}/embeddings"
      payload = {"model": model, "input": texts}
      headers = {"Authorization": f"Bearer {api_key}"}
      with httpx.Client(timeout=settings.llm_timeout_seconds) as client:
          resp = client.post(url, json=payload, headers=headers)
          resp.raise_for_status()
          data = resp.json()
      try:
          return [item["embedding"] for item in data["data"]]
      except (KeyError, TypeError) as e:
          raise ModelUnavailableError(f"embedding 响应结构异常: {str(data)[:300]}") from e


def _call_chat(cfg, model, messages, temperature, max_tokens, timings: dict | None = None) -> str:
      provider = cfg["provider"]
      base_url = (cfg.get("base_url") or "").rstrip("/")
      api_key = cfg.get("api_key")
      if provider == "ollama":
          # base_url 取自部署级 OLLAMA_BASE_URL:
          # model_configs 种子里的 localhost 在容器内不可达(容器间用服务名)。
          return _chat_ollama(settings.ollama_base_url.rstrip("/"), model, messages, temperature, max_tokens, timings)
      # 外部 Provider 没有 Ollama 那套分段时间,extra.timings 只对 ollama 生效
      return _chat_openai_compatible(base_url, model, messages, temperature, max_tokens, api_key, provider)


def _call_embed(cfg, model, texts) -> list[list[float]]:
      provider = cfg["provider"]
      base_url = (cfg.get("base_url") or "").rstrip("/")
      api_key = cfg.get("api_key")
      if provider == "ollama":
          return _embed_ollama(settings.ollama_base_url.rstrip("/"), model, texts)
      return _embed_openai_compatible(base_url, model, texts, api_key, provider)

def chat(
      messages: list[dict],
      *,
      model: str | None = None,
      provider: str | None = None,
      temperature: float | None = None,
      max_tokens: int | None = None,
  ) -> ChatResult:
      cfg = _resolve_config("chat", provider, model)
      provider_name = cfg["provider"]
      model_name = cfg["model_name"]
      temperature = _coalesce(temperature, cfg.get("temperature"), settings.default_chat_temperature)
      max_tokens = _coalesce(max_tokens, cfg.get("max_tokens"), settings.default_chat_max_tokens)

      # 每次调用独立的计时容器:dict 在请求内创建,天然隔离并发请求
      timings: dict = {}

      def fb_call(fb_cfg):
          return _call_chat(fb_cfg, fb_cfg["model_name"], messages, temperature, max_tokens, timings)

      start = time.perf_counter()
      try:
          content = _with_retry(
              lambda: _call_chat(cfg, model_name, messages, temperature, max_tokens, timings),
              retries=settings.llm_max_retries,
          )
      except ModelNotFoundError:
          fb = _try_fallback("chat", provider_name, fb_call)
          if fb is None:
              raise
          content, provider_name, model_name = fb
      except ModelUnavailableError:
          fb = _try_fallback("chat", provider_name, fb_call)
          if fb is None:
              raise
          content, provider_name, model_name = fb
      except httpx.HTTPStatusError as e:
          err = (
              ModelNotFoundError(MODEL_MISSING_HINT.format(model=model_name))
              if e.response.status_code == 404
              else ModelUnavailableError(f"模型调用失败 HTTP {e.response.status_code}: {e.response.text[:300]}")
          )
          fb = _try_fallback("chat", provider_name, fb_call)
          if fb is None:
              raise err from e
          content, provider_name, model_name = fb
      except httpx.HTTPError as e:
          fb = _try_fallback("chat", provider_name, fb_call)
          if fb is None:
              raise ModelUnavailableError(f"模型调用失败: {e}") from e
          content, provider_name, model_name = fb
      except Exception as e:
          fb = _try_fallback("chat", provider_name, fb_call)
          if fb is None:
              raise ModelUnavailableError(f"模型调用失败: {e}") from e
          content, provider_name, model_name = fb

      latency_ms = int((time.perf_counter() - start) * 1000)
      return ChatResult(
          content=content,
          provider=provider_name,
          model=model_name,
          latency_ms=latency_ms,
          extra={"timings": timings} if timings else {},
      )


def embed(
      texts: list[str],
      *,
      model: str | None = None,
      provider: str | None = None,
  ) -> EmbedResult:
      cfg = _resolve_config("embed", provider, model)
      provider_name = cfg["provider"]
      model_name = cfg["model_name"]

      def fb_call(fb_cfg):
          return _call_embed(fb_cfg, fb_cfg["model_name"], texts)

      start = time.perf_counter()
      try:
          embeddings = _with_retry(
              lambda: _call_embed(cfg, model_name, texts),
              retries=settings.llm_max_retries,
          )
      except ModelNotFoundError:
          fb = _try_fallback("embed", provider_name, fb_call)
          if fb is None:
              raise
          embeddings, provider_name, model_name = fb
      except ModelUnavailableError:
          fb = _try_fallback("embed", provider_name, fb_call)
          if fb is None:
              raise
          embeddings, provider_name, model_name = fb
      except httpx.HTTPStatusError as e:
          err = (
              ModelNotFoundError(MODEL_MISSING_HINT.format(model=model_name))
              if e.response.status_code == 404
              else ModelUnavailableError(f"embedding 调用失败 HTTP {e.response.status_code}: {e.response.text[:300]}")
          )
          fb = _try_fallback("embed", provider_name, fb_call)
          if fb is None:
              raise err from e
          embeddings, provider_name, model_name = fb
      except httpx.HTTPError as e:
          fb = _try_fallback("embed", provider_name, fb_call)
          if fb is None:
              raise ModelUnavailableError(f"embedding 调用失败: {e}") from e
          embeddings, provider_name, model_name = fb
      except Exception as e:
          fb = _try_fallback("embed", provider_name, fb_call)
          if fb is None:
              raise ModelUnavailableError(f"embedding 调用失败: {e}") from e
          embeddings, provider_name, model_name = fb

      latency_ms = int((time.perf_counter() - start) * 1000)
      dim = len(embeddings[0]) if embeddings else 0
      return EmbedResult(embeddings=embeddings, dim=dim, provider=provider_name, model=model_name, latency_ms=latency_ms)