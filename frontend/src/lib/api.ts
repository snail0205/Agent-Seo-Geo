const DEV_TOKEN = 'dev-frontend-token'

interface ApiEnvelope<T> {
  status: 'success' | 'error'
  trace_id?: string
  duration_ms?: number
  data: T | null
  error: { code: string; message: string } | null
}

export async function api<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'X-Dev-Token': DEV_TOKEN,
      ...(options.headers ?? {}),
    },
  })
  const body = (await res.json()) as ApiEnvelope<T>
  if (body.status === 'error' || !res.ok) {
    throw new Error(body.error?.message || `请求失败(${res.status})`)
  }
  return body.data as T
}
