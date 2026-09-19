import { useEffect, useRef, useState } from "react"

export interface TaskProgressEvent {
  taskId: number
  status: string
  stage: string | null
  progress: number
  message?: string | null
  at: string
}

export interface TaskStreamState {
  /** 最新一帧进度 */
  event: TaskProgressEvent | null
  /** 收到的阶段序列,用于画时间线 */
  events: TaskProgressEvent[]
  connected: boolean
  error: string | null
}

const TERMINAL = new Set(["completed", "failed", "pending_review", "canceled"])

export function isTerminalStatus(status: string | null | undefined): boolean {
  return !!status && TERMINAL.has(status)
}

const EMPTY: TaskStreamState = { event: null, events: [], connected: false, error: null }

/**
 * 订阅单个任务的阶段进度(PRD 4「前端通过 SSE 获取进度」)。
 *
 * 两点注意:
 * 1. EventSource 不能自定义请求头,令牌只能走 query —— 由开发期 DevAuthGuard 兜住,
 *    换成真实鉴权(JWT/Cookie)后要把这个分支删掉;
 * 2. 服务端在任务终态时会主动 complete,此时浏览器会触发 onerror,这不算失败
 *    (EventSource 把它当断线),所以终态后不再报错、也不再重连。
 */
export function useTaskStream(
  taskId: number | null,
  enabled = true,
  /**
   * 每帧进度的回调。放在 hook 里而不是让调用方用 useEffect 监听返回值,
   * 是为了避免「回调触发父组件 setState → 父组件重建回调 → effect 再次触发」
   * 的无限循环;这里用 ref 持有回调,订阅只依赖 taskId/enabled。
   */
  onEvent?: (event: TaskProgressEvent) => void,
): TaskStreamState {
  const [state, setState] = useState<TaskStreamState>(EMPTY)
  const callbackRef = useRef(onEvent)
  useEffect(() => {
    callbackRef.current = onEvent
  })

  useEffect(() => {
    if (taskId == null || !enabled) {
      setState(EMPTY)
      return
    }

    setState(EMPTY)
    // 不再需要 ?token=:EventSource 对同源请求会自动携带 Cookie,而会话就是 Cookie。
    // (之前把令牌放进 query 是开发期权宜,会留在访问日志与 Referer 里。)
    const url = `/api/tasks/${taskId}/stream`
    const source = new EventSource(url)
    let done = false

    source.addEventListener("progress", (raw) => {
      let payload: TaskProgressEvent
      try {
        payload = JSON.parse((raw as MessageEvent).data) as TaskProgressEvent
      } catch {
        return
      }
      setState((prev) => {
        const last = prev.events[prev.events.length - 1]
        // 重试会让同一阶段重复上报:同阶段同时间戳视为重复,避免时间线上出现幽灵节点
        const duplicated = last && last.stage === payload.stage && last.at === payload.at
        return {
          event: payload,
          events: duplicated ? prev.events : [...prev.events, payload],
          connected: true,
          error: null,
        }
      })
      callbackRef.current?.(payload)
      if (isTerminalStatus(payload.status)) {
        done = true
        source.close()
      }
    })

    source.onopen = () => setState((prev) => ({ ...prev, connected: true, error: null }))

    source.onerror = () => {
      source.close()
      if (done) return
      setState((prev) => ({ ...prev, connected: false, error: "进度流已断开,可刷新查看最新状态" }))
    }

    return () => {
      done = true
      source.close()
    }
  }, [taskId, enabled])

  return state
}
