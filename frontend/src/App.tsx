import { BrowserRouter, Routes, Route, NavLink, useLocation } from "react-router-dom"
  import { useMemo } from "react"
  import {
    LayoutDashboard,
    Sparkles,
    Map,
    Search,
    PenTool,
    Wrench,
    Link2,
    Bot,
    Users,
    FileText,
    ListChecks,
    Cpu,
    Bell,
    Settings,
    Plug,
    Library,
    Globe,
    Loader2,
    LogOut,
    ShieldAlert,
    Radar,
  } from "lucide-react"
  import { cn } from "@/lib/utils"
  import Dashboard from "@/pages/Dashboard"
  import KeywordResearch from "@/pages/KeywordResearch"
  import ContentWorkbench from "@/pages/ContentWorkbench"
  import SiteAudit from "@/pages/SiteAudit"
  import TaskCenter from "@/pages/TaskCenter"
  import ModelConfigCenter from "@/pages/ModelConfigCenter"
  import ArticleLibrary from "@/pages/ArticleLibrary"
  import Backlinks from "@/pages/Backlinks"
  import GeoPerformance from "@/pages/GeoPerformance"
  import Citations from "@/pages/Citations"
  import Reports from "@/pages/Reports"
  import Competitors from "@/pages/Competitors"
  import SerpResearch from "@/pages/SerpResearch"
  import Alerts from "@/pages/Alerts"
  import AiVisibility from "@/pages/AiVisibility"
  // 页面组件与 lucide 的 Settings 图标同名,这里用别名避免冲突
  import SettingsPage from "@/pages/Settings"
  import ProjectSelector from "@/components/ProjectSelector"
  import Login from "@/pages/Login"
  import { AuthProvider, isAdmin, useAuth } from "@/lib/auth"


    interface NavItem {
      to: string
      label: string
      icon: typeof LayoutDashboard
      end?: boolean
      badge?: string
    }

    const OVERVIEW_NAV: NavItem[] = [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
      { to: "/ai-visibility", label: "AI Visibility", icon: Radar },
      { to: "/geo", label: "Geo Performance", icon: Map },
      { to: "/keywords", label: "Keyword Research", icon: Search },
      { to: "/serp", label: "SERP Research", icon: Globe },
      { to: "/content", label: "Content Studio", icon: PenTool },
      { to: "/library", label: "Article Library", icon: Library },
    ]

    const MANAGE_NAV: NavItem[] = [
      { to: "/tasks", label: "Tasks", icon: ListChecks },
      { to: "/audit", label: "Technical SEO", icon: Wrench },
      { to: "/model-config", label: "Model Config", icon: Cpu },
      { to: "/backlinks", label: "Backlinks", icon: Link2 },
      { to: "/citations", label: "AI Citations", icon: Bot },
      { to: "/competitors", label: "Competitors", icon: Users },
      { to: "/reports", label: "Reports", icon: FileText },
      { to: "/alerts", label: "Alerts", icon: Bell },
      { to: "/settings", label: "Settings", icon: Settings },
    ]

    const ALL_NAV = [...OVERVIEW_NAV, ...MANAGE_NAV]

    function NavSection({ title, items }: { title: string; items: NavItem[] }) {
      return (
        <div className="px-3">
          <p className="px-2 pb-1.5 pt-4 text-[11px] font-semibold uppercase tracking-widest text-slate-400">
            {title}
          </p>
          <nav className="space-y-0.5">
            {items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  cn(
                    "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                    isActive
                      ? "bg-white text-slate-900 shadow-sm ring-1 ring-slate-900/5"
                      : "text-slate-500 hover:bg-slate-900/[0.04] hover:text-slate-900",
                  )
                }
              >
                <item.icon className="size-4" />
                <span className="flex-1">{item.label}</span>
                {item.badge && (
                  <span className="rounded-full bg-[#7E67F6]/10 px-1.5 py-px text-[10px] font-semibold text-[#7E67F6]">
                    {item.badge}
                  </span>
                )}
              </NavLink>
            ))}
          </nav>
        </div>
      )
    }

    function Placeholder() {
      const { pathname } = useLocation()
      const label = ALL_NAV.find((n) => n.to === pathname)?.label ?? "Coming soon"
      return (
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-[#7E67F6]/10 text-[#7E67F6]">
            <Sparkles className="size-6" />
          </div>
          <h1 className="text-xl font-semibold text-slate-900">{label}</h1>
          <p className="max-w-sm text-center text-sm text-slate-500">This section is coming soon.</p>
        </div>
      )
    }

    /** 无权限时的占位(后端同样会返回 403,这里只是别让用户对着报错页面猜) */
    function Forbidden() {
      return (
        <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
          <div className="flex size-12 items-center justify-center rounded-2xl bg-amber-500/10 text-amber-600">
            <ShieldAlert className="size-6" />
          </div>
          <h1 className="text-xl font-semibold text-slate-900">没有访问权限</h1>
          <p className="max-w-sm text-center text-sm text-slate-500">
            该功能仅管理员可用(模型配置包含外部 Provider 的密钥)。请联系管理员提升权限。
          </p>
        </div>
      )
    }

    /** 应用外壳:先做会话门禁,未登录只渲染登录页 */
    function AppShell() {
      const { user, authenticated, loading, logout, devBypass } = useAuth()

      // 管理员才能看到模型配置入口;后端对同一接口也会 403,这里只是不误导
      const manageNav = useMemo(
        () => MANAGE_NAV.filter((n) => n.to !== "/model-config" || isAdmin(user)),
        [user],
      )

      if (loading) {
        return (
          <div className="flex min-h-screen items-center justify-center bg-[#F8F9FD]">
            <Loader2 className="size-5 animate-spin text-slate-400" />
          </div>
        )
      }
      if (!authenticated) return <Login />

      return (
          <div className="flex min-h-screen bg-[#F8F9FD] text-slate-900">
            <aside className="hidden h-screen w-60 shrink-0 flex-col border-r border-slate-200/70 bg-[#F8F9FD] px-3 py-5 md:flex">
              <div className="mb-2 px-2">
                <div className="text-[17px] font-bold leading-tight">
                  <span className="text-[#7E67F6]">SEOGEO</span>{" "}
                  <span className="font-medium text-slate-400">AGENT</span>
                </div>
              </div>

              <div className="px-3">
                  <ProjectSelector />
                </div>

              <NavSection title="Overview" items={OVERVIEW_NAV} />
              <NavSection title="Manage" items={manageNav} />

              <div className="mt-auto space-y-3">
                <button className="flex w-full items-center gap-2.5 rounded-xl bg-white p-3 text-left shadow-sm ring-1 ring-slate-900/5 transition-colors
    hover:ring-slate-900/10">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#7E67F6]/10 text-[#7E67F6]">
                    <Plug className="size-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-semibold leading-none text-slate-900">
                      83 Integrations
                    </span>
                    <span className="mt-0.5 block text-[11px] text-slate-400">Manage connections</span>
                  </span>
                </button>

                {/* 真实登录用户(原先是写死的占位账号) */}
                <div className="flex items-center gap-2.5 rounded-xl px-2 py-1.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#7E67F6] text-xs font-semibold text-white">
                    {(user?.displayName || user?.email || "?").slice(0, 2).toUpperCase()}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold leading-none text-slate-900">
                      {user?.displayName || user?.email}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-slate-400">
                      {devBypass ? "开发模式(绕过登录)" : isAdmin(user) ? "管理员" : "成员"}
                    </span>
                  </span>
                  <button
                    onClick={() => void logout()}
                    title="退出登录"
                    className="flex size-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-900/[0.06] hover:text-slate-700"
                  >
                    <LogOut className="size-4" />
                  </button>
                </div>
              </div>
            </aside>

            <main className="min-w-0 flex-1 px-6 py-6">
              <Routes>
                <Route path="/" element={<Dashboard />} />
                <Route path="/keywords" element={<KeywordResearch />} />
                <Route path="/content" element={<ContentWorkbench />} />
                <Route path="/library" element={<ArticleLibrary />} />
                <Route path="/audit" element={<SiteAudit />} />
                <Route path="/tasks" element={<TaskCenter />} />
                <Route path="/model-config" element={isAdmin(user) ? <ModelConfigCenter /> : <Forbidden />} />
                <Route path="/backlinks" element={<Backlinks />} />
                <Route path="/geo" element={<GeoPerformance />} />
                <Route path="/citations" element={<Citations />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="/competitors" element={<Competitors />} />
                <Route path="/serp" element={<SerpResearch />} />
                <Route path="/alerts" element={<Alerts />} />
                <Route path="/ai-visibility" element={<AiVisibility />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="*" element={<Placeholder />} />
              </Routes>
            </main>
          </div>
      )
    }

    export default function App() {
      return (
        <BrowserRouter>
          <AuthProvider>
            <AppShell />
          </AuthProvider>
        </BrowserRouter>
      )
    }