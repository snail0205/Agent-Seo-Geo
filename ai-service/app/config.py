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

    # SERP 采集层（自建 SearXNG，PRD 5.1；见 infra/searxng/settings.yml）
    searxng_base_url: str = "http://localhost:8888"
    # 比 llm_timeout_seconds 短得多：SearXNG 不可用时必须快速失败并降级，
    # 不能拖住整个关键词扩展。
    searxng_timeout_seconds: float = 15.0

@lru_cache
def get_settings() -> Settings:
    return Settings()
settings = get_settings()