from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

# 仓库根目录 .env（本文件位于 ai-service/app/config.py，向上 2 级即仓库根）
_REPO_ROOT_ENV = Path(__file__).resolve().parents[2] / ".env"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(_REPO_ROOT_ENV) if _REPO_ROOT_ENV.is_file() else None),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "seogeo-ai-service"
    log_level: str = "INFO"

    # 数据库(model_configs 模型配置中心)
    database_url: str = "postgresql://postgres:postgres@localhost:5433/seogeo"

    # Ollama 默认配置（model_configs 无记录或数据库不可用时兜底）
    ollama_base_url: str = "http://localhost:11434"
    default_chat_model: str = "qwen2.5:3b"
    default_embed_model: str = "nomic-embed-text"
    default_chat_temperature: float = 0.7
    default_chat_max_tokens: int = 2048
    # 兜底 Provider（PRD：Ollama 不可用时切换外部 LLM）
    fallback_llm_provider: str = "openai"
    # 服务间鉴权
    internal_api_token: str = "dev-internal-token"
    # 模型调用超时与重试
    llm_timeout_seconds: float = 120.0
    llm_max_retries: int = 1
    # Ollama 模型驻留时长(Ollama 的 keep_alive)。默认 5 分钟就会把模型从显存换出,
    # 空闲后的下一次调用要重新加载。本项目的使用节奏是"偶尔用一次",
    # 反复加载的代价高于常驻占用的显存。设 "-1" 表示永不换出。
    ollama_keep_alive: str = "30m"

    # SERP 采集层（自建 SearXNG，PRD 5.1；见 infra/searxng/settings.yml）
    searxng_base_url: str = "http://localhost:8888"
    # 比 llm_timeout_seconds 短得多：SearXNG 不可用时必须快速失败并降级，
    # 不能拖住整个关键词扩展。
    searxng_timeout_seconds: float = 15.0
    # SERP 熔断：SearXNG 挂掉时"每次都试一次再失败"会让每次关键词扩展白等一次请求
    # 耗时（实测 502 场景约 2.8s，占端到端 5.7s 的一半）。连续失败 N 次后暂停调用
    # cooldown 秒，到点放一次探测(half-open)。
    serp_breaker_failures: int = 3
    serp_breaker_cooldown_seconds: float = 120.0

@lru_cache
def get_settings() -> Settings:
    return Settings()
settings = get_settings()