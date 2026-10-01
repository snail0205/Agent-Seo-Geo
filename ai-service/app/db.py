import logging
import psycopg
from psycopg_pool import ConnectionPool
from . import secret_box
from .config import settings
from .errors import ApiError

logger = logging.getLogger(__name__)


class DbUnavailableError(ApiError):
    def __init__(self, message: str):
        super().__init__(message, status_code=503, code="database_unavailable")


_pool: ConnectionPool | None =None

def init_pool() -> None:
      global _pool
      if _pool is not None:
          return
      try:
          # 同步连通性探测:postgres 未启动时快速失败,把 _pool 置空走 env 兜底,
          # 避免每次请求都白等 pool 超时(实测 create_task + get_default_model 各拖 5s)
          with psycopg.connect(settings.database_url, connect_timeout=3) as _conn:
              _conn.execute("SELECT 1")
      except Exception as e:
          logger.warning("database unavailable: %s (AI 服务降级为环境变量模型配置)", e)
          _pool = None
          return
      try:
          _pool = ConnectionPool(
              conninfo=settings.database_url,
              min_size=1,
              max_size=5,
              open=True,
              timeout=3,
          )
          logger.info("database pool ready")
      except Exception as e:
          logger.warning("database pool init failed: %s (AI 服务降级为环境变量模型配置)", e)
          _pool = None


def close_pool() -> None:
    global _pool
    if _pool is not None:
        try:
            _pool.close()
        finally:
            _pool = None


def _require_pool() -> ConnectionPool:
    if _pool is None:
        raise DbUnavailableError("数据库连接池未初始化")
    return _pool


def _row_to_config(row) -> dict | None:
      if row is None:
          return None
      # api_key 在库里是 AES-256-GCM 密文(由 NestJS 写入,见 secret_box.py):
      # 这里解成明文交给 model_router。明文/plain: 前缀的老数据原样返回。
      api_key = row[3]
      if api_key:
          try:
              api_key = secret_box.decrypt_secret(api_key)
          except Exception as e:
              # 解不开就等于没有密钥:让调用方走"模型不可用"的正常分支,
              # 把原因打进日志,而不是把密文当密钥发出去换来一个 401。
              logger.error("模型配置的 api_key 解密失败: %s", e)
              api_key = None
      return {
          "provider": row[0],
          "model_name": row[1],
          "base_url": row[2],
          "api_key": api_key,
          "temperature": float(row[4]) if row[4] is not None else None,
          "max_tokens": int(row[5]) if row[5] is not None else None,
      }


def get_default_model(capability: str = "chat", provider: str | None = None) -> dict | None:
      """返回启用状态下的默认模型配置；无匹配返回 None，数据库异常抛 DbUnavailableError。"""
      pool = _require_pool()
      sql = """
          SELECT provider, model_name, base_url, api_key, temperature, max_tokens
          FROM model_configs
          WHERE capability = %s AND is_active = true
      """
      params: list = [capability]
      if provider:
          sql += " AND provider = %s"
          params.append(provider)
      sql += " ORDER BY is_default DESC, id ASC LIMIT 1"
      try:
          with pool.connection() as conn:
              cur = conn.execute(sql, params)
              return _row_to_config(cur.fetchone())
      except Exception as e:
          logger.warning("get_default_model failed: %s", e)
          raise DbUnavailableError("数据库查询失败") from e


def get_model(provider: str, model_name: str) -> dict | None:
      pool = _require_pool()
      try:
          with pool.connection() as conn:
              cur = conn.execute(
                  """
                  SELECT provider, model_name, base_url, api_key, temperature, max_tokens
                  FROM model_configs
                  WHERE provider = %s AND model_name = %s AND is_active = true
                  """,
                  (provider, model_name),
              )
              return _row_to_config(cur.fetchone())
      except Exception as e:
          logger.warning("get_model failed: %s", e)
          raise DbUnavailableError("数据库查询失败") from e