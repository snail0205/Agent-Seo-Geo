import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, Loader2, RefreshCw, ShieldAlert, UserPlus, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { isAdmin, useAuth } from "@/lib/auth"
import { cn } from "@/lib/utils"

interface ManagedUser {
  id: number
  email: string
  displayName: string | null
  role: string
  isActive: boolean
  lastLoginAt: string | null
  createdAt: string
}

interface SessionRow {
  id: number
  createdAt: string
  lastSeenAt: string | null
  expiresAt: string
  ip: string | null
  userAgent: string | null
}

const ROLE_LABEL: Record<string, string> = { admin: "管理员", member: "成员" }

function fmtTime(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/**
 * 设置页:账号、会话与用户管理(PRD 5.1)。
 *
 * 用户管理仅管理员可见可用;后端 /api/auth/users 同样按角色 403,前端只是不误导。
 */
export default function Settings() {
  const { user, logout } = useAuth()
  const admin = isAdmin(user)

  const [users, setUsers] = useState<ManagedUser[]>([])
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)

  const [newEmail, setNewEmail] = useState("")
  const [newName, setNewName] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [newRole, setNewRole] = useState("member")
  const [creating, setCreating] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const tasks: [Promise<SessionRow[]>, Promise<ManagedUser[]> | null] = [
        api<SessionRow[]>("/api/auth/sessions"),
        admin ? api<ManagedUser[]>("/api/auth/users") : null,
      ]
      const [s, u] = await Promise.all([tasks[0], tasks[1] ?? Promise.resolve(null)])
      setSessions(s ?? [])
      setUsers(u ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [admin])

  useEffect(() => {
    void load()
  }, [load])

  async function createUser() {
    if (creating) return
    setCreating(true)
    setError(null)
    setNotice(null)
    try {
      await api<ManagedUser>("/api/auth/users", {
        method: "POST",
        body: JSON.stringify({
          email: newEmail.trim(),
          password: newPassword,
          role: newRole,
          display_name: newName.trim() || undefined,
        }),
      })
      setNotice(`已创建用户 ${newEmail.trim()}`)
      setNewEmail("")
      setNewName("")
      setNewPassword("")
      setNewRole("member")
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCreating(false)
    }
  }

  async function patchUser(id: number, patch: Record<string, unknown>, label: string) {
    setBusyId(id)
    setError(null)
    setNotice(null)
    try {
      await api(`/api/auth/users/${id}`, { method: "PATCH", body: JSON.stringify(patch) })
      setNotice(label)
      await load()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusyId(null)
    }
  }

  async function resetPassword(id: number, email: string) {
    const next = window.prompt(`为 ${email} 设置新密码(至少 8 位)`)
    if (!next) return
    await patchUser(id, { password: next }, `已重置 ${email} 的密码(其所有会话已失效)`)
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">设置</h1>
          <p className="mt-1 text-sm text-slate-500">账号信息、登录会话与成员管理</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
          {loading ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <RefreshCw className="mr-1 size-3.5" />}
          刷新
        </Button>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 ring-1 ring-red-100">{error}</p>
      )}
      {notice && (
        <p className="flex items-center gap-1.5 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 ring-1 ring-emerald-100">
          <CheckCircle2 className="size-4" /> {notice}
        </p>
      )}

      <Card className="ring-slate-900/5">
        <CardHeader>
          <CardTitle>当前账号</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-[13px] sm:grid-cols-3">
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-400">邮箱</p>
            <p className="font-medium text-slate-800">{user?.email}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-400">显示名称</p>
            <p className="font-medium text-slate-800">{user?.displayName || "—"}</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-wide text-slate-400">角色</p>
            <p className="font-medium text-slate-800">{ROLE_LABEL[user?.role ?? ""] ?? user?.role}</p>
          </div>
        </CardContent>
      </Card>

      <Card className="ring-slate-900/5">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>我的登录会话</CardTitle>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await api("/api/auth/logout-all", { method: "POST" })
              await logout()
            }}
          >
            退出其他所有会话
          </Button>
        </CardHeader>
        <CardContent className="space-y-2">
          {sessions.length === 0 ? (
            <p className="text-[13px] text-slate-400">没有可显示的会话(开发期绕过登录时不记录会话)。</p>
          ) : (
            sessions.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-[12px]"
              >
                <span className="font-mono text-slate-500">#{s.id}</span>
                <span className="text-slate-600">建立 {fmtTime(s.createdAt)}</span>
                <span className="text-slate-600">最近活跃 {fmtTime(s.lastSeenAt)}</span>
                <span className="text-slate-400">到期 {fmtTime(s.expiresAt)}</span>
                <span className="max-w-[240px] truncate text-slate-400" title={s.userAgent ?? ""}>
                  {s.ip || "—"} · {s.userAgent || "—"}
                </span>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {admin && (
        <Card className="ring-slate-900/5">
          <CardHeader>
            <CardTitle>成员管理</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-4">
              <Input placeholder="邮箱" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
              <Input placeholder="显示名称(可选)" value={newName} onChange={(e) => setNewName(e.target.value)} />
              <Input
                placeholder="初始密码(≥8 位)"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <div className="flex gap-2">
                <select
                  value={newRole}
                  onChange={(e) => setNewRole(e.target.value)}
                  className="h-8 flex-1 rounded-lg border border-slate-200 bg-white px-2 text-[13px] text-slate-700"
                >
                  <option value="member">成员</option>
                  <option value="admin">管理员</option>
                </select>
                <Button onClick={() => void createUser()} disabled={creating || !newEmail || !newPassword}>
                  {creating ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <UserPlus className="mr-1 size-3.5" />}
                  添加
                </Button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="border-y border-slate-100 text-left text-[11px] uppercase tracking-wide text-slate-400">
                    <th className="px-2 py-2 font-medium">用户</th>
                    <th className="px-2 py-2 font-medium">角色</th>
                    <th className="px-2 py-2 font-medium">状态</th>
                    <th className="px-2 py-2 font-medium">最近登录</th>
                    <th className="px-2 py-2 font-medium">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users.map((u) => (
                    <tr key={u.id} className={cn(busyId === u.id && "opacity-60")}>
                      <td className="px-2 py-2">
                        <span className="font-medium text-slate-800">{u.displayName || "—"}</span>
                        <span className="ml-2 text-slate-400">{u.email}</span>
                        {u.id === user?.id && (
                          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">你</span>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        <select
                          value={u.role}
                          onChange={(e) => void patchUser(u.id, { role: e.target.value }, `已更新 ${u.email} 的角色`)}
                          className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-[12px]"
                        >
                          <option value="member">成员</option>
                          <option value="admin">管理员</option>
                        </select>
                      </td>
                      <td className="px-2 py-2">
                        {u.isActive ? (
                          <span className="flex items-center gap-1 text-emerald-600">
                            <CheckCircle2 className="size-3.5" /> 启用
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-slate-400">
                            <XCircle className="size-3.5" /> 已停用
                          </span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-slate-500">{fmtTime(u.lastLoginAt)}</td>
                      <td className="px-2 py-2">
                        <div className="flex gap-1.5">
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              void patchUser(
                                u.id,
                                { isActive: !u.isActive },
                                `${u.email} 已${u.isActive ? "停用" : "启用"}`,
                              )
                            }
                          >
                            {u.isActive ? "停用" : "启用"}
                          </Button>
                          <Button variant="outline" size="sm" onClick={() => void resetPassword(u.id, u.email)}>
                            重置密码
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p className="flex items-start gap-1.5 text-[11px] text-slate-400">
              <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
              系统会始终保留至少一个启用状态的管理员;停用或重置密码会立即吊销该用户的所有登录会话。
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
