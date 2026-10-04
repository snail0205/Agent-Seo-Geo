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
    # 内部服务默认不暴露 /docs 与 /openapi.json（会列出全部内部端点结构）
    ai_docs_enabled: bool = False

    # 数据库(model_configs 模型配置中心)
    database_url: str = "postgresql://postgres:postgres@localhost:5433/seogeo"

    # 跨进程抓取限速用的 Redis(与 NestJS 侧共用同一批槽位键 seogeo:crawl:slot:<origin>,
    # 所以两侧的抓取节奏是同一份 —— 多实例扩容后仍守同一条最小间隔)。
    redis_url: str = "redis://localhost:6379"
    # 显式设为 false 才关闭;Redis 不可用时自动降级为进程内限速(抓取不能被可观测性组件拖垮)
    crawl_distributed_limit: bool = True

    # RAG 检索质量(PRD 6.3 要求重排)。两者都是"不会报错、只会让生成内容跑偏"的坑:
    # 相似度很低的片段照样进提示词 → 模型拿无关材料硬写(幻觉的主要来源);
    # 同一页面的相邻分块彼此高度相似 → Top-K 被同一段内容占满,模型看到同一个意思 K 遍。
    # rag_min_similarity:低于该相似度的候选一律丢弃(0 = 不过滤,保留旧行为);
    # rag_mmr_lambda:MMR 的相关性与多样性权重,1.0 = 退化为纯相似度排序。
    rag_min_similarity: float = 0.2
    rag_mmr_lambda: float = 0.7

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
    # 凭据解密(与 NestJS 侧 secret-box.ts 同序):model_configs.api_key 是加密存储的,
    # 外部 Provider 的调用发生在本服务,所以这里必须能解开。SECRET_KEY 为准,
    # CMS_SECRET_KEY 是历史别名(改名会让已加密数据当场解不开,故保留)。
    secret_key: str = ""
    cms_secret_key: str = ""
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

    # 抓取合规（PRD 11 合规「抓取需遵守站点规则与公开接口限制」）
    # 与 NestJS 侧 nestjs-api/src/common/crawl-policy.ts 用同一组语义，
    # 环境变量名也保持一致，避免两边规则漂移。
    crawl_robots_enabled: bool = True
    # 同源两次请求的最小间隔（毫秒）；robots 里的 Crawl-delay 更大时以它为准
    crawl_min_interval_ms: int = 1000
    crawl_robots_ttl_ms: int = 3600_000
    # robots.txt 取不到（5xx/网络异常）时：allow（默认，避免对方临时故障挡住正常抓取）或 deny
    crawl_robots_on_error: str = "allow"
    crawl_user_agent: str = ""
    # 出站地址白名单：默认拒绝内网/本机目标（SSRF 防护）。
    # 两种写法（与 NestJS 侧 url-guard.ts 同一口径）：
    #   - true / 1 / yes：放开全部内网（本地手工调试用）；
    #   - 逗号分隔的 host 或 host:port 白名单（如 127.0.0.1:1633）：只放开指定目标。
    # 校验脚本用第二种：只放开 mock 站点，其余内网目标照样被拒 —— 写 true 会把整条
    # 防线关掉，那样"重定向到内网会被拦下"的断言端到端就永远验不到了。
    # 生产环境不应出现这个变量。
    crawl_allow_private_hosts: str = ""

@lru_cache
def get_settings() -> Settings:
    return Settings()
settings = get_settings()