"""凭据解密(与 NestJS 侧 nestjs-api/src/common/secret-box.ts 对称)。

为什么 Python 也要有:model_configs.api_key 由 NestJS 加密入库,但**外部 Provider 的调用
发生在 FastAPI 侧**(model_router 直接读库拿 key,见 db.py)。加密只有"写进去"和"读出来"
两端都闭环才成立,所以这里的格式必须与 TS 侧逐字节一致:

    密文 = "enc:v1:" + base64(iv,12B) + ":" + base64(tag,16B) + ":" + base64(ciphertext)
    密钥 = sha256(SECRET_KEY 去首尾空白后的 UTF-8 字节)  -> 32 字节
    算法 = AES-256-GCM,tag 单独存放(Node 的 createCipheriv 默认行为)

密钥来源与 TS 侧同序:SECRET_KEY 优先,CMS_SECRET_KEY 作为历史别名兜底。

兼容:老数据是明文,或被打过 "plain:" 前缀。两种都必须能读,否则这次收紧会让
历史配置当场失效。
"""
import base64
import hashlib
import logging

from .config import settings

logger = logging.getLogger(__name__)

PREFIX_ENC = "enc:v1:"
PREFIX_PLAIN = "plain:"

_KEY_VARS = ("secret_key", "cms_secret_key")


def _key() -> bytes | None:
    """返回 32 字节密钥;未配置返回 None。变量顺序即优先级。"""
    for name in _KEY_VARS:
        raw = (getattr(settings, name, "") or "").strip()
        if raw:
            return hashlib.sha256(raw.encode("utf-8")).digest()
    return None


def key_source() -> str | None:
    """当前密钥来自哪个环境变量(未配置为 None),用于日志与告警。"""
    for name in _KEY_VARS:
        if (getattr(settings, name, "") or "").strip():
            return name.upper()
    return None


def is_encrypted(stored: str | None) -> bool:
    return bool(stored) and stored.startswith(PREFIX_ENC)


def decrypt_secret(stored: str | None) -> str | None:
    """把库里的凭证还原成明文。明文/plain: 前缀原样返回。

    密文但缺少 cryptography 或密钥时**抛错而不是返回原文** —— 返回一段
    "enc:v1:..." 当密钥用,只会让外部 Provider 回一个难以理解的 401。
    """
    if not stored:
        return None
    if stored.startswith(PREFIX_PLAIN):
        return stored[len(PREFIX_PLAIN):]
    if not stored.startswith(PREFIX_ENC):
        return stored

    key = _key()
    if key is None:
        raise RuntimeError(
            "库中存在加密的模型密钥,但未配置 SECRET_KEY(或历史别名 CMS_SECRET_KEY),无法解密"
        )
    try:
        from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    except ImportError as e:  # pragma: no cover - 依赖缺失时的明确指引
        raise RuntimeError(
            "库中存在加密的模型密钥,但 ai-service 缺少 cryptography 依赖(见 requirements.txt)"
        ) from e

    parts = stored[len(PREFIX_ENC):].split(":")
    if len(parts) != 3:
        raise ValueError("模型密钥密文格式非法")
    iv_b64, tag_b64, data_b64 = parts
    iv = base64.b64decode(iv_b64)
    tag = base64.b64decode(tag_b64)
    data = base64.b64decode(data_b64)
    # Python 的 AESGCM 要求 tag 追加在密文尾部,而 Node 是分开存的
    return AESGCM(key).decrypt(iv, data + tag, None).decode("utf-8")
