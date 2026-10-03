/**
 * API 客户端。
 *
 * 鉴权已从「共享静态令牌」改为 httpOnly Cookie 会话(PRD 5.1/11):
 * Cookie 由浏览器自动携带,因此这里不再注入任何令牌头 —— JS 也读不到令牌,
 * 这正是 httpOnly 的意义。
 *
 * 会话过期(401)不再"由调用方自行决定":原先这里把责任推给调用方,但全仓库
 * 只有 auth.tsx 一处判断过 ApiError.status,其余 17 个页面都只是把 e.message
 * 塞进错误条 —— 用户在分钟级 AI 任务中途掉线后,只会看到一句「未登录或会话已过期」,
 * 人还停在原页面,必须自己想到刷新。现在由这里统一通知 AuthProvider 清会话,
 * AppShell 随即渲染登录页。
 */
interface ApiEnvelope<T> {
  status: 'success' | 'error'
  trace_id?: string
  duration_ms?: number
  data: T | null
  error: { code: string; message: string } | null
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/**
 * 默认超时。取 5 分钟是刻意的:批量类接口(竞品批量分析、RAG 入库、外链批量检查)
 * 在同步兜底路径上确实可能跑几分钟,设短了会把正常请求掐断。它存在的意义不是
 * "卡住就快点失败",而是**不能永远不失败** —— 没有超时时后端一旦挂住,
 * 页面按钮会永久 disabled,用户只能刷新页面。
 */
const DEFAULT_TIMEOUT_MS = 300_000

type UnauthorizedHandler = () => void
let onUnauthorized: UnauthorizedHandler | null = null

/** 由 AuthProvider 注册:任意业务接口返回 401 时统一处理(清会话 → 回登录页) */
export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler
}

export async function api<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const { signal: callerSignal, ...rest } = options
  const timeoutSignal = AbortSignal.timeout(DEFAULT_TIMEOUT_MS)
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal

  let res: Response
  try {
    res = await fetch(path, {
      ...rest,
      credentials: 'same-origin',
      signal,
      headers: {
        'Content-Type': 'application/json',
        ...(rest.headers ?? {}),
      },
    })
  } catch (e) {
    // 调用方主动取消(组件卸载 / 切项目)原样抛出,由调用方决定要不要吞掉
    if (e instanceof DOMException && e.name === 'AbortError') throw e
    if (e instanceof DOMException && e.name === 'TimeoutError') {
      throw new ApiError(`请求超时(${Math.round(DEFAULT_TIMEOUT_MS / 1000)} 秒):${path}`, 408)
    }
    throw new ApiError(`网络请求失败:${e instanceof Error ? e.message : String(e)}`, 0)
  }

  const text = await res.text()
  let body: ApiEnvelope<T> | null = null
  try {
    body = text ? (JSON.parse(text) as ApiEnvelope<T>) : null
  } catch {
    // 非 JSON 响应(如网关错误页)走下面的兜底错误
  }

  // /api/auth/* 的 401 表示"当前未登录",是登录页依赖的正常语义,
  // 不能当成"会话刚刚过期"去触发跳转(否则登录页会自己把自己刷掉)。
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    onUnauthorized?.()
  }

  if (!res.ok || body?.status === 'error') {
    throw new ApiError(body?.error?.message || `请求失败(${res.status})`, res.status)
  }
  return (body?.data ?? null) as T
}
