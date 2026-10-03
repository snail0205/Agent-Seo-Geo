import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
import { api, ApiError, setUnauthorizedHandler } from "@/lib/api"

export interface AuthUser {
  id: number
  email: string
  displayName: string | null
  role: string
  devBypass?: boolean
}

interface AuthState {
  user: AuthUser | null
  /** 是否真的用账号登录(开发期绕过登录时为 false) */
  authenticated: boolean
  /** 本会话是不是「开发期绕过」会话(来自 /api/auth/me 的用户标记) */
  devBypass: boolean
  /** 服务端是否允许 X-Dev-Token 绕过(环境开关,仅用于提示,不代表当前会话) */
  bypassAvailable: boolean
  /** users 表为空:需要走首次初始化 */
  setupRequired: boolean
  loading: boolean
  /** 会话在页面使用过程中过期(被服务端吊销或超时),登录页据此给出明确提示 */
  sessionExpired: boolean
  dismissSessionExpired: () => void
  login: (email: string, password: string) => Promise<void>
  setup: (email: string, password: string, displayName?: string) => Promise<void>
  logout: () => Promise<void>
}

const AuthContext = createContext<AuthState | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null)
  const [authenticated, setAuthenticated] = useState(false)
  const [devBypass, setDevBypass] = useState(false)
  const [bypassAvailable, setBypassAvailable] = useState(false)
  const [setupRequired, setSetupRequired] = useState(false)
  const [loading, setLoading] = useState(true)
  const [sessionExpired, setSessionExpired] = useState(false)

  const refresh = useCallback(async () => {
    setSetupRequired(true) // 先假定未初始化,拿到状态后再纠正
    try {
      const status = await api<{ setupRequired: boolean; devBypass: boolean }>("/api/auth/status")
      setSetupRequired(status.setupRequired)
      // 注意:status.devBypass 是「服务端开了绕过开关」,不是「当前会话在绕过」。
      // 之前把它写进会话标记,导致正常登录后界面仍显示「开发模式」。
      setBypassAvailable(status.devBypass)
    } catch {
      // 状态接口失败不阻断:继续试探 /me,真连不上会在下面表现为未登录
    }
    try {
      const me = await api<{ user: AuthUser | null; authenticated: boolean }>("/api/auth/me")
      setUser(me.user)
      setAuthenticated(me.authenticated)
      setDevBypass(!!me.user?.devBypass)
    } catch (e) {
      // 401 是正常状态(未登录),不当成错误弹出来
      if (!(e instanceof ApiError && e.status === 401)) console.warn("获取会话失败", e)
      setUser(null)
      setAuthenticated(false)
      setDevBypass(false)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  /**
   * 注册全局 401 处理(见 lib/api.ts)。
   *
   * 任意业务接口返回 401 就说明会话已经被服务端判定失效(过期或被吊销),
   * 此时清掉本地会话态 → AppShell 会立刻渲染登录页,并给出「会话已过期」的提示。
   * 这比原先"每个页面各自把错误文案塞进错误条、人还停在原页面"要有用得多。
   */
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null)
      setAuthenticated(false)
      setDevBypass(false)
      setSessionExpired(true)
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  const dismissSessionExpired = useCallback(() => setSessionExpired(false), [])

  const login = useCallback(async (email: string, password: string) => {
    const data = await api<{ user: AuthUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    })
    setUser(data.user)
    setAuthenticated(true)
    setDevBypass(false) // 真登录一定不是绕过会话
    setSetupRequired(false)
    setSessionExpired(false)
  }, [])

  const setup = useCallback(async (email: string, password: string, displayName?: string) => {
    const data = await api<{ user: AuthUser }>("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify({ email, password, display_name: displayName }),
    })
    setUser(data.user)
    setAuthenticated(true)
    setDevBypass(false)
    setSetupRequired(false)
    setSessionExpired(false)
  }, [])

  const logout = useCallback(async () => {
    try {
      await api("/api/auth/logout", { method: "POST" })
    } finally {
      setUser(null)
      setAuthenticated(false)
      setDevBypass(false)
      // 主动登出不是"过期",不要给用户看过期提示
      setSessionExpired(false)
    }
  }, [])

  const value = useMemo<AuthState>(
    () => ({
      user,
      authenticated,
      devBypass,
      bypassAvailable,
      setupRequired,
      loading,
      sessionExpired,
      dismissSessionExpired,
      login,
      setup,
      logout,
    }),
    [
      user,
      authenticated,
      devBypass,
      bypassAvailable,
      setupRequired,
      loading,
      sessionExpired,
      dismissSessionExpired,
      login,
      setup,
      logout,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error("useAuth 必须在 AuthProvider 内使用")
  return ctx
}

export function isAdmin(user: AuthUser | null): boolean {
  return user?.role === "admin"
}
