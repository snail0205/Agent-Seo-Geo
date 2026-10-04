import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, Loader2, RefreshCw, ShieldAlert, UserPlus, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { api } from "@/lib/api"
import { AI_DISCLOSURE_LABELS, AI_DISCLOSURE_OPTIONS, DEFAULT_AI_DISCLOSURE } from "@/lib/ai-disclosure"
import { isAdmin, useAuth } from "@/lib/auth"
import { useProject } from "@/lib/project"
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

/** 项目成员(项目级 ACL) */
interface MemberRow {
  userId: number
  account: string
  displayName: string | null
  role: string
  source: string
}

const MEMBER_ROLE_LABEL: Record<string, string> = { owner: "归属人", editor: "可读写", viewer: "只读" }

/** CMS 发布目标(凭证只回传 hasSecret,不回传密钥) */
interface CmsSiteRow {
  id: number
  name: string
  kind: string
  baseUrl: string | null
  username: string | null
  hasSecret: boolean
  defaultStatus: string
  /** AI 披露策略(none | meta | jsonld | visible),PRD 11 合规 */
  aiDisclosure: string
  isActive: boolean
}

const CMS_KIND_LABEL: Record<string, string> = {
  internal: "站内发布",
  wordpress: "WordPress",
  webhook: "Webhook",
}

/** 已导入远端媒体库的图片(后端 CmsMedia 的视图对象) */
interface CmsMediaRow {
  id: number
  siteId: number
  projectId: number
  sourceUrl: string
  remoteId: string | null
  remoteUrl: string | null
  filename: string
  contentType: string
  bytes: number
  altText: string | null
  createdAt: string
  /** 同一来源地址之前已经传过,本次直接复用(清单接口不置位,只有导入响应会带 true) */
  reused: boolean
}

const ROLE_LABEL: Record<string, string> = { admin: "管理员", member: "成员" }

function fmtTime(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 图片字节数转可读大小:媒体清单里几万字节的数字肉眼没法比大小 */
function humanBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—"
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * 设置页:账号、会话与用户管理(PRD 5.1)。
 *
 * 用户管理仅管理员可见可用;后端 /api/auth/users 同样按角色 403,前端只是不误导。
 */
export default function Settings() {
  const { user, logout } = useAuth()
  const admin = isAdmin(user)
  const { currentProject, currentProjectId } = useProject()

  const [users, setUsers] = useState<ManagedUser[]>([])
  const [sessions, setSessions] = useState<SessionRow[]>([])
  const [members, setMembers] = useState<MemberRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)

  const [newEmail, setNewEmail] = useState("")
  const [newName, setNewName] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [newRole, setNewRole] = useState("member")
  const [creating, setCreating] = useState(false)

  // 项目成员:归属人(或全局 admin)才能改,普通人只读
  const [memberAccount, setMemberAccount] = useState("")
  const [memberRole, setMemberRole] = useState("editor")
  const [memberBusy, setMemberBusy] = useState(false)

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

  // 项目成员随「当前项目」变化重新加载
  const loadMembers = useCallback(async () => {
    if (!currentProjectId) {
      setMembers([])
      return
    }
    try {
      setMembers(await api<MemberRow[]>(`/api/projects/${currentProjectId}/members`))
    } catch (e) {
      // 无读权限时静默:成员列表为空比整页报错更合适(页面其它部分仍可用)
      console.warn("加载项目成员失败", e)
      setMembers([])
    }
  }, [currentProjectId])

  useEffect(() => {
    void loadMembers()
  }, [loadMembers])

  const amOwner = members.some((m) => m.userId === user?.id && m.role === "owner")
  const canManageMembers = admin || amOwner

  // ---- CMS 发布目标 ----
  const [cmsSites, setCmsSites] = useState<CmsSiteRow[]>([])
  const [cmsTest, setCmsTest] = useState<Record<number, string>>({})
  const [newSiteName, setNewSiteName] = useState("")
  const [newSiteKind, setNewSiteKind] = useState("wordpress")
  const [newSiteUrl, setNewSiteUrl] = useState("")
  const [newSiteUser, setNewSiteUser] = useState("")
  const [newSiteSecret, setNewSiteSecret] = useState("")
  const [newSiteStatus, setNewSiteStatus] = useState("draft")
  // AI 披露策略:默认 meta(合规优先),站点级配置会在每次发布时套用
  const [newSiteDisclosure, setNewSiteDisclosure] = useState<string>(DEFAULT_AI_DISCLOSURE)
  const [cmsBusy, setCmsBusy] = useState(false)

  // 媒体库:导入图片 / 查看已导入。一次只开一个站点的面板,免得两处输入串味
  const [mediaFormSiteId, setMediaFormSiteId] = useState<number | null>(null)
  const [mediaListSiteId, setMediaListSiteId] = useState<number | null>(null)
  const [mediaRows, setMediaRows] = useState<CmsMediaRow[]>([])
  const [mediaSourceUrl, setMediaSourceUrl] = useState("")
  const [mediaAlt, setMediaAlt] = useState("")
  const [mediaBusy, setMediaBusy] = useState(false)
  // 媒体相关报错就地显示:后端会给出中文原因(类型不在白名单 / 超大小上限 /
  // 内网地址被拒 / 站点类型没有媒体库),摆在这一行旁边才看得出是哪一步失败了
  const [mediaError, setMediaError] = useState<string | null>(null)
  const [mediaNotice, setMediaNotice] = useState<string | null>(null)

  const loadCmsSites = useCallback(async () => {
    if (!currentProjectId) {
      setCmsSites([])
      return
    }
    try {
      setCmsSites(await api<CmsSiteRow[]>(`/api/cms/sites?project_id=${currentProjectId}`))
    } catch {
      setCmsSites([])
    }
  }, [currentProjectId])

  useEffect(() => {
    void loadCmsSites()
  }, [loadCmsSites])

  // 换项目后站点整体换了一批,残留的媒体面板会指向另一个项目的站点,一律收起
  useEffect(() => {
    setMediaFormSiteId(null)
    setMediaListSiteId(null)
    setMediaRows([])
    setMediaSourceUrl("")
    setMediaAlt("")
    setMediaError(null)
    setMediaNotice(null)
  }, [currentProjectId])

  /** 展开/收起某个站点的图片导入表单 */
  function toggleMediaForm(site: CmsSiteRow) {
    setMediaListSiteId(null)
    setMediaRows([])
    setMediaError(null)
    setMediaNotice(null)
    setMediaFormSiteId((cur) => (cur === site.id ? null : site.id))
  }

  /** 展开/收起已导入清单:收起时顺手清掉内容,下次展开重新拉 */
  async function toggleMediaList(site: CmsSiteRow) {
    if (!currentProjectId) return
    setMediaError(null)
    setMediaNotice(null)
    if (mediaListSiteId === site.id) {
      setMediaListSiteId(null)
      setMediaRows([])
      return
    }
    setMediaBusy(true)
    try {
      setMediaRows(await api<CmsMediaRow[]>(`/api/cms/sites/${site.id}/media?project_id=${currentProjectId}`))
      setMediaListSiteId(site.id)
    } catch (e) {
      setMediaError(e instanceof Error ? e.message : String(e))
    } finally {
      setMediaBusy(false)
    }
  }

  /** 把一张图从 URL 导入对方媒体库(会往对方站点写文件,所以与发布同级权限) */
  async function importMedia(site: CmsSiteRow) {
    if (!currentProjectId || mediaBusy) return
    const sourceUrl = mediaSourceUrl.trim()
    if (!sourceUrl) {
      setMediaError("请填写图片来源地址")
      return
    }
    setMediaBusy(true)
    setMediaError(null)
    setMediaNotice(null)
    try {
      const row = await api<CmsMediaRow>(`/api/cms/sites/${site.id}/media`, {
        method: "POST",
        body: JSON.stringify({
          project_id: currentProjectId,
          source_url: sourceUrl,
          alt_text: mediaAlt.trim() || undefined,
        }),
      })
      setMediaSourceUrl("")
      setMediaAlt("")
      setMediaNotice(`已导入 ${row.filename}(${humanBytes(row.bytes)})${row.reused ? ",复用已有图片" : ""}`)
      // 清单正开着就顺手刷新;刷不动不影响导入结果本身,所以这里吞掉错误
      if (mediaListSiteId === site.id) {
        try {
          setMediaRows(await api<CmsMediaRow[]>(`/api/cms/sites/${site.id}/media?project_id=${currentProjectId}`))
        } catch {
          setMediaListSiteId(null)
        }
      }
    } catch (e) {
      setMediaError(e instanceof Error ? e.message : String(e))
    } finally {
      setMediaBusy(false)
    }
  }

  async function addCmsSite() {
    if (!currentProjectId || cmsBusy) return
    if (!newSiteName.trim()) return
    setCmsBusy(true)
    setError(null)
    setNotice(null)
    try {
      await api("/api/cms/sites", {
        method: "POST",
        body: JSON.stringify({
          project_id: currentProjectId,
          name: newSiteName.trim(),
          kind: newSiteKind,
          base_url: newSiteUrl.trim() || undefined,
          username: newSiteUser.trim() || undefined,
          secret: newSiteSecret || undefined,
          default_status: newSiteStatus,
          ai_disclosure: newSiteDisclosure,
        }),
      })
      setNotice(`已添加发布目标「${newSiteName.trim()}」`)
      setNewSiteName("")
      setNewSiteUrl("")
      setNewSiteUser("")
      setNewSiteSecret("")
      await loadCmsSites()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCmsBusy(false)
    }
  }

  async function testCmsSite(id: number) {
    if (!currentProjectId) return
    setCmsBusy(true)
    try {
      const res = await api<{ ok: boolean; message: string }>(`/api/cms/sites/${id}/test`, {
        method: "POST",
        body: JSON.stringify({ project_id: currentProjectId }),
      })
      setCmsTest((prev) => ({ ...prev, [id]: `${res.ok ? "✅" : "❌"} ${res.message}` }))
    } catch (e) {
      setCmsTest((prev) => ({ ...prev, [id]: `❌ ${e instanceof Error ? e.message : String(e)}` }))
    } finally {
      setCmsBusy(false)
    }
  }

  async function removeCmsSite(id: number, name: string) {
    if (!currentProjectId) return
    if (!window.confirm(`删除发布目标「${name}」?`)) return
    setCmsBusy(true)
    try {
      await api(`/api/cms/sites/${id}?project_id=${currentProjectId}`, { method: "DELETE" })
      setNotice(`已删除「${name}」`)
      await loadCmsSites()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCmsBusy(false)
    }
  }

  async function toggleCmsSite(site: CmsSiteRow) {
    if (!currentProjectId) return
    setCmsBusy(true)
    try {
      await api(`/api/cms/sites/${site.id}`, {
        method: "PATCH",
        body: JSON.stringify({ project_id: currentProjectId, is_active: !site.isActive }),
      })
      await loadCmsSites()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCmsBusy(false)
    }
  }

  /** 改披露策略:就地 PATCH,不必删站点重建(凭证不会被动到) */
  async function setCmsDisclosure(site: CmsSiteRow, mode: string) {
    if (!currentProjectId) return
    setCmsBusy(true)
    setError(null)
    try {
      await api(`/api/cms/sites/${site.id}`, {
        method: "PATCH",
        body: JSON.stringify({ project_id: currentProjectId, ai_disclosure: mode }),
      })
      setNotice(`「${site.name}」的 AI 披露方式已改为 ${AI_DISCLOSURE_LABELS[mode] ?? mode}`)
      await loadCmsSites()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setCmsBusy(false)
    }
  }

  async function addMember() {
    if (!currentProjectId || memberBusy) return
    const account = memberAccount.trim()
    if (!account) return
    setMemberBusy(true)
    setError(null)
    setNotice(null)
    try {
      await api(`/api/projects/${currentProjectId}/members`, {
        method: "POST",
        body: JSON.stringify({ account, role: memberRole }),
      })
      setNotice(`已把 ${account} 加为${MEMBER_ROLE_LABEL[memberRole] ?? memberRole}`)
      setMemberAccount("")
      await loadMembers()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setMemberBusy(false)
    }
  }

  async function setMemberRoleOf(userId: number, role: string) {
    if (!currentProjectId) return
    setMemberBusy(true)
    setError(null)
    try {
      await api(`/api/projects/${currentProjectId}/members/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({ role }),
      })
      await loadMembers()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setMemberBusy(false)
    }
  }

  async function removeMember(userId: number, account: string) {
    if (!currentProjectId) return
    if (!window.confirm(`把 ${account} 移出项目?`)) return
    setMemberBusy(true)
    setError(null)
    try {
      await api(`/api/projects/${currentProjectId}/members/${userId}`, { method: "DELETE" })
      setNotice(`已移除 ${account}`)
      await loadMembers()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setMemberBusy(false)
    }
  }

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

      <Card className="ring-slate-900/5">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>项目成员</CardTitle>
          <span className="text-[12px] text-slate-400">
            {currentProject ? currentProject.name : "未选择项目"}
            {!canManageMembers && " · 仅归属人或管理员可修改"}
          </span>
        </CardHeader>
        <CardContent className="space-y-3">
          {!currentProjectId ? (
            <p className="text-[13px] text-slate-400">请先在左上角选择一个项目。</p>
          ) : members.length === 0 ? (
            <p className="text-[13px] text-slate-400">该项目暂无成员记录。</p>
          ) : (
            <div className="space-y-1.5">
              {members.map((m) => (
                <div
                  key={m.userId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-[13px]"
                >
                  <span className="min-w-0">
                    <span className="font-medium text-slate-800">{m.displayName || m.account}</span>
                    <span className="ml-2 text-slate-400">{m.account}</span>
                    {m.userId === user?.id && (
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">你</span>
                    )}
                  </span>
                  <span className="flex items-center gap-2">
                    {m.role === "owner" || !canManageMembers ? (
                      <span className="rounded-md bg-[#7E67F6]/10 px-2 py-0.5 text-[11px] font-medium text-[#7E67F6]">
                        {MEMBER_ROLE_LABEL[m.role] ?? m.role}
                      </span>
                    ) : (
                      <>
                        <select
                          value={m.role}
                          disabled={memberBusy}
                          onChange={(e) => void setMemberRoleOf(m.userId, e.target.value)}
                          className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-[12px]"
                        >
                          <option value="editor">可读写</option>
                          <option value="viewer">只读</option>
                        </select>
                        <Button variant="outline" size="sm" disabled={memberBusy} onClick={() => void removeMember(m.userId, m.account)}>
                          移出
                        </Button>
                      </>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}

          {canManageMembers && currentProjectId && (
            <div className="flex flex-wrap gap-2">
              <Input
                placeholder="按账号添加成员(邮箱或用户名)"
                value={memberAccount}
                onChange={(e) => setMemberAccount(e.target.value)}
                className="max-w-[280px]"
              />
              <select
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value)}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[13px] text-slate-700"
              >
                <option value="editor">可读写</option>
                <option value="viewer">只读</option>
              </select>
              <Button onClick={() => void addMember()} disabled={memberBusy || !memberAccount.trim()}>
                {memberBusy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <UserPlus className="mr-1 size-3.5" />}
                添加成员
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="ring-slate-900/5">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>CMS 发布目标</CardTitle>
          <span className="text-[12px] text-slate-400">
            凭证以 AES-256-GCM 加密入库，接口不回传 · 仅归属人或管理员可维护
          </span>
        </CardHeader>
        <CardContent className="space-y-3">
          {cmsSites.length === 0 ? (
            <p className="text-[13px] text-slate-400">
              还没有配置发布目标。添加后可在「文章库 → 发布」里选择它，把文章推到 WordPress 或任意 webhook 接收端。
            </p>
          ) : (
            <div className="space-y-1.5">
              {cmsSites.map((s) => (
                <div key={s.id} className="rounded-lg border border-slate-100 px-3 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                    <span className="min-w-0">
                      <span className="font-medium text-slate-800">{s.name}</span>
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                        {CMS_KIND_LABEL[s.kind] ?? s.kind}
                      </span>
                      {!s.isActive && <span className="ml-2 text-[11px] text-slate-400">已停用</span>}
                      {!s.hasSecret && s.kind !== "internal" && (
                        <span className="ml-2 text-[11px] text-amber-600">未配置密钥</span>
                      )}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Button variant="outline" size="sm" disabled={cmsBusy} onClick={() => void testCmsSite(s.id)}>
                        测试连接
                      </Button>
                      <Button variant="outline" size="sm" disabled={cmsBusy} onClick={() => void toggleCmsSite(s)}>
                        {s.isActive ? "停用" : "启用"}
                      </Button>
                      <Button variant="outline" size="sm" disabled={cmsBusy} onClick={() => void removeCmsSite(s.id, s.name)}>
                        删除
                      </Button>
                    </span>
                  </div>
                  {s.baseUrl && (
                    <p className="mt-1 truncate text-[11px] text-slate-400">
                      {s.baseUrl}
                      {s.username ? ` · ${s.username}` : ""} · 默认推送为 {s.defaultStatus === "publish" ? "发布" : "草稿"}
                    </p>
                  )}
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span>AI 披露方式</span>
                    <select
                      value={s.aiDisclosure}
                      disabled={cmsBusy}
                      onChange={(e) => void setCmsDisclosure(s, e.target.value)}
                      className="h-7 rounded-md border border-slate-200 bg-white px-1.5 text-[11px] text-slate-700"
                    >
                      {AI_DISCLOSURE_OPTIONS.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                    <span className="text-slate-400">
                      发布 AI 生成的文章时注入；人工手写的文章不会被标注
                    </span>
                  </div>
                  {cmsTest[s.id] && <p className="mt-1 text-[11px] text-slate-600">{cmsTest[s.id]}</p>}

                  {/* 媒体库只有 WordPress 有(webhook / 站内发布没有远端媒体库可写) */}
                  {s.kind === "wordpress" && (
                    <div className="mt-1.5 space-y-1.5 border-t border-slate-100 pt-1.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                        <span className="text-slate-500">媒体库</span>
                        <Button variant="outline" size="sm" disabled={mediaBusy} onClick={() => toggleMediaForm(s)}>
                          {mediaFormSiteId === s.id ? "收起导入" : "图片导入"}
                        </Button>
                        <Button variant="outline" size="sm" disabled={mediaBusy} onClick={() => void toggleMediaList(s)}>
                          {mediaListSiteId === s.id ? "收起清单" : "查看已导入"}
                        </Button>
                        {mediaBusy && <Loader2 className="size-3.5 animate-spin text-slate-400" />}
                        {/* 提示只挂在正开着的那个面板上,免得它的文字看着像属于另一个站点 */}
                        {mediaNotice && (mediaFormSiteId === s.id || mediaListSiteId === s.id) && (
                          <span className="text-emerald-600">{mediaNotice}</span>
                        )}
                      </div>

                      {mediaFormSiteId === s.id && (
                        <div className="space-y-1.5 rounded-lg border border-slate-100 bg-slate-50/60 p-2">
                          <p className="text-[11px] text-slate-500">
                            从公开可访问的图片地址导入到该站点的媒体库；仅支持 PNG/JPEG/GIF/WebP，内网或本机地址会被拒绝。
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <Input
                              placeholder="图片来源 URL https://…/cover.png"
                              value={mediaSourceUrl}
                              onChange={(e) => setMediaSourceUrl(e.target.value)}
                              disabled={mediaBusy}
                            />
                            <Input
                              placeholder="alt 文本（可选，建议填写）"
                              value={mediaAlt}
                              onChange={(e) => setMediaAlt(e.target.value)}
                              disabled={mediaBusy}
                            />
                          </div>
                          <div className="flex items-center gap-2">
                            <Button size="sm" disabled={mediaBusy || !mediaSourceUrl.trim()} onClick={() => void importMedia(s)}>
                              {mediaBusy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
                              导入到媒体库
                            </Button>
                            <Button size="sm" variant="outline" disabled={mediaBusy} onClick={() => setMediaFormSiteId(null)}>
                              取消
                            </Button>
                          </div>
                          {mediaError && (
                            <p className="rounded-md bg-red-50 px-2 py-1 text-[11px] text-red-600 ring-1 ring-red-100">
                              {mediaError}
                            </p>
                          )}
                        </div>
                      )}

                      {mediaListSiteId === s.id && (
                        <div className="space-y-1 rounded-lg border border-slate-100 bg-slate-50/60 p-2">
                          {mediaError && (
                            <p className="rounded-md bg-red-50 px-2 py-1 text-[11px] text-red-600 ring-1 ring-red-100">
                              {mediaError}
                            </p>
                          )}
                          {mediaRows.length === 0 ? (
                            <p className="text-[11px] text-slate-400">这个站点还没有导入过图片。</p>
                          ) : (
                            mediaRows.map((m) => (
                              <div key={m.id} className="flex flex-wrap items-center gap-2 text-[11px]">
                                {m.remoteUrl ? (
                                  <img
                                    src={m.remoteUrl}
                                    alt={m.altText || m.filename}
                                    className="size-9 shrink-0 rounded object-cover ring-1 ring-slate-200"
                                  />
                                ) : (
                                  <span className="flex size-9 shrink-0 items-center justify-center rounded bg-slate-100 text-[10px] text-slate-400">
                                    无图
                                  </span>
                                )}
                                <span className="max-w-[200px] truncate text-slate-700" title={m.filename}>
                                  {m.filename}
                                </span>
                                <span className="text-slate-400">{humanBytes(m.bytes)}</span>
                                <span className="text-slate-400">{fmtTime(m.createdAt)}</span>
                                {m.reused && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-500">复用已有</span>
                                )}
                                {m.remoteUrl && (
                                  <a
                                    href={m.remoteUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[#7E67F6] hover:underline"
                                  >
                                    远端打开
                                  </a>
                                )}
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-3">
            <Input placeholder="名称(如 主站 WordPress)" value={newSiteName} onChange={(e) => setNewSiteName(e.target.value)} />
            <select
              value={newSiteKind}
              onChange={(e) => setNewSiteKind(e.target.value)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[13px] text-slate-700"
            >
              <option value="wordpress">WordPress</option>
              <option value="webhook">Webhook</option>
              <option value="internal">站内发布</option>
            </select>
            <select
              value={newSiteStatus}
              onChange={(e) => setNewSiteStatus(e.target.value)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[13px] text-slate-700"
            >
              <option value="draft">默认推草稿</option>
              <option value="publish">默认直接发布</option>
            </select>
            <Input
              placeholder={newSiteKind === "webhook" ? "接收地址 https://…/hook" : "站点根地址 https://blog.example.com"}
              value={newSiteUrl}
              onChange={(e) => setNewSiteUrl(e.target.value)}
              className="sm:col-span-2"
            />
            <Input placeholder="用户名(WordPress 用)" value={newSiteUser} onChange={(e) => setNewSiteUser(e.target.value)} />
            <Input
              placeholder="应用密码 / 令牌"
              type="password"
              value={newSiteSecret}
              onChange={(e) => setNewSiteSecret(e.target.value)}
              className="sm:col-span-2"
            />
            <label className="flex flex-col gap-1">
              <span className="text-[11px] text-slate-500">AI 披露方式</span>
              <select
                value={newSiteDisclosure}
                onChange={(e) => setNewSiteDisclosure(e.target.value)}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[13px] text-slate-700"
              >
                {AI_DISCLOSURE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <Button className="sm:col-span-2" onClick={() => void addCmsSite()} disabled={cmsBusy || !newSiteName.trim()}>
              {cmsBusy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
              添加发布目标
            </Button>
          </div>
          <p className="text-[11px] text-slate-400">
            WordPress 需在「用户资料 → 应用程序密码」生成应用密码；Webhook 会把文章以 JSON POST 到接收地址
            （带 <code>Authorization: Bearer &lt;令牌&gt;</code>），便于接 n8n / Zapier / 自建构建钩子。
            AI 披露方式决定发布时往正文里注入什么标记（PRD 11 合规），可在列表里随时改。
          </p>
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
