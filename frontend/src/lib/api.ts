/**
 * API 客户端。
 *
 * 鉴权已从「共享静态令牌」改为 httpOnly Cookie 会话(PRD 5.1/11):
 * Cookie 由浏览器自动携带,因此这里不再注入任何令牌头 —— JS 也读不到令牌,
 * 这正是 httpOnly 的意义。401 由调用方(通常是 AuthProvider)决定是否跳登录页。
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

export async function api<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...options,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
  })

  const text = await res.text()
  let body: ApiEnvelope<T> | null = null
  try {
    body = text ? (JSON.parse(text) as ApiEnvelope<T>) : null
  } catch {
    // 非 JSON 响应(如网关错误页)走下面的兜底错误
  }

  if (!res.ok || body?.status === 'error') {
    throw new ApiError(body?.error?.message || `请求失败(${res.status})`, res.status)
  }
  return (body?.data ?? null) as T
}
