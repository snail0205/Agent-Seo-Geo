import { useState, type FormEvent } from "react"
import { Clock3, Loader2, Lock, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useAuth } from "@/lib/auth"

/**
 * 登录 / 首次初始化(PRD 5.1)。
 *
 * 首次初始化只在 users 表为空时由后端放行(/api/auth/setup),因此这里可以直接
 * 根据 /api/auth/status 切换表单,而不需要在前端维护"是否已初始化"的状态。
 */
export default function Login() {
  const { login, setup, setupRequired, sessionExpired, dismissSessionExpired } = useAuth()
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const firstRun = setupRequired

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if (firstRun) await setup(email.trim(), password, displayName.trim() || undefined)
      else await login(email.trim(), password)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8F9FD] px-4">
      <div className="w-full max-w-sm rounded-2xl bg-white p-7 shadow-sm ring-1 ring-slate-900/5">
        <div className="mb-6 flex items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-xl bg-[#7E67F6]/10 text-[#7E67F6]">
            <Sparkles className="size-4" />
          </span>
          <div>
            <p className="text-[15px] font-bold leading-tight">
              <span className="text-[#7E67F6]">SEOGEO</span>{" "}
              <span className="font-medium text-slate-400">AGENT</span>
            </p>
            <p className="text-[11px] text-slate-400">
              {firstRun ? "首次使用:创建管理员账号" : "登录以继续"}
            </p>
          </div>
        </div>

        <form onSubmit={submit} className="space-y-3">
          {/* 会话在使用过程中过期时,这里说明原因 —— 否则用户只会觉得"莫名其妙被踢出来了" */}
          {sessionExpired && (
            <div className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 ring-1 ring-amber-200/70">
              <Clock3 className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
              <p className="text-[12px] leading-relaxed text-amber-800">
                会话已过期或被吊销,请重新登录。
                <button
                  type="button"
                  onClick={dismissSessionExpired}
                  className="ml-1 underline underline-offset-2 hover:text-amber-900"
                >
                  知道了
                </button>
              </p>
            </div>
          )}

          {firstRun && (
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-slate-600">显示名称(可选)</span>
              <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Administrator" />
            </label>
          )}

          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-slate-600">邮箱</span>
            <Input
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              required
            />
          </label>

          <label className="block">
            <span className="mb-1 block text-[12px] font-medium text-slate-600">
              密码{firstRun && <span className="text-slate-400">(至少 8 位)</span>}
            </span>
            <Input
              type="password"
              autoComplete={firstRun ? "new-password" : "current-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              required
            />
          </label>

          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-[12px] text-red-600 ring-1 ring-red-100">{error}</p>
          )}

          <Button type="submit" disabled={busy} className="w-full">
            {busy ? <Loader2 className="mr-1 size-4 animate-spin" /> : <Lock className="mr-1 size-4" />}
            {firstRun ? "创建管理员并进入" : "登录"}
          </Button>
        </form>

        <p className="mt-4 text-[11px] leading-relaxed text-slate-400">
          登录态存放在 httpOnly Cookie 中,浏览器脚本读不到令牌;会话可在「设置」里吊销。
        </p>
      </div>
    </div>
  )
}
