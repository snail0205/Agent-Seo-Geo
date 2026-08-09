import time
from dataclasses import dataclass,field
import httpx
from .config import settings
from .db import get_default_model
from .errors import ApiError

#提示文本：Ollama 未拉取模型时的明确指引
MODEL_MISSING_HINT = (
    "本地模型不可用：请先执行 `ollama pull {model}`,"
    "或在模型配置中心切换/配置其它 Provider(需 base_url / api_key)。"
)

@dataclass
class ChatResult:
    content: str
    provicder: str
    model: str
    latency_ms: int
    extra: dict = field(defualt_factory=dict)

@dataclass
class EmbedResult:
    embeddings: list[list[float]]
    dim: int
    provider: str
    model: str
    latency_ms: int