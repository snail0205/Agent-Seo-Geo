import json
import logging

from .db import _require_pool
logger = logging.getLogger(__name__)

def _json(value) -> str: return json.dumps(value,ensure_ascii=False, default=str)
def create_task(
        task_type: str,
        *,
        project_id: int | None = None,
        trace_id: str | None = None,
        input_json: dict | None = None,
        model_provider: str | None = None,
        model_name: str | None = None,
) -> int | None:
    """插入 ai_tasks 记录并返回 id;数据库不可用时返回 None(不影响主流程)。"""
    try:
        pool = _require_pool()
        with pool.connection() as conn:
            cur = conn.execute(
                """
                  INSERT INTO ai_tasks
                      (task_type, status, stage, input_json, trace_id, model_provider, model_name,
                       created_at, started_at)
                  VALUES (%s, 'running', 'init', %s, %s, %s, %s, now(), now())
                  RETURNING id
                  """,
                  (task_type, _json(input_json),trace_id, model_provider,model_name),
            )
            row = cur.fetchone()
            return row[0] if row else None
    except Exception as e:
        logger.warning("create_task failed (task_type=%s): %s", task_type, e)
        return None

def update_task(
     task_id: int | None,
      *,
      status: str | None = None,
      stage: str | None = None,
      output_json: dict | None = None,
      error_message: str | None = None,
      duration_ms: int | None = None,
      model_provider: str | None = None,
      model_name: str | None = None,
) -> None:
    if not task_id:
        return
    sets: list[str] = []
    params: list = []
    if status is not None:
        sets.append("status = %s")
        params.append(status)
    if status in ("completed", "failed"):
        sets.append("finished_at = now()")
    if stage is not None:
        sets.append("stage = %s")
        params.append(stage)
    if output_json is not None:
        sets.append("output_json = %s")
        params.append(_json(output_json))
    if error_message is not None:
        sets.append("error_message = %s")
        params.append(error_message)
    if duration_ms is not None:
        sets.append("duration_ms = %s")
        params.append(duration_ms)
    if model_provider is not None:
        sets.append("model_provider = %s")
        params.append(model_provider)
    if model_name is not None:
        sets.append("model_name = %s")
        params.append(model_name)
    if not sets:
        return
    params.append(task_id)
    try:
        pool = _require_pool()
        with pool.connection() as conn:
            conn.execute(f"UPDATE ai_tasks SET {', '.join(sets)} WHERE id = %s", params)
    except Exception as e:
          logger.warning("update_task failed (task_id=%s): %s", task_id, e)