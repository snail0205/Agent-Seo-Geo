import { BrowserRouter, Routes, Route, NavLink, useLocation } from "react-router-dom"
  import { Suspense, lazy, useMemo } from "react"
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
  // 页面全部按路由懒加载。
  //
  // 原先 17 个页面都是静态 import,整个应用打成一个 chunk —— 实测 968 KB
  // (gzip 约 248 KB),连只有管理员能进的「模型配置」和首屏完全用不到的
  // 「文章库」都在里面,用户必须先把这些代码下载完才能看到登录页。
  // 改成 lazy 之后每个页面各自成 chunk,首屏只加载当前路由需要的代码。
  // Login 刻意保持静态导入:它是未登录用户的入口,懒加载只会多一次往返。
  const Dashboard = lazy(() => import("@/pages/Dashboard"))
  const KeywordResearch = lazy(() => import("@/pages/KeywordResearch"))
  const ContentWorkbench = lazy(() => import("@/pages/ContentWorkbench"))
  const SiteAudit = lazy(() => import("@/pages/SiteAudit"))
  const TaskCenter = lazy(() => import("@/pages/TaskCenter"))
  const ModelConfigCenter = lazy(() => import("@/pages/ModelConfigCenter"))
  const ArticleLibrary = lazy(() => import("@/pages/ArticleLibrary"))
  const Backlinks = lazy(() => import("@/pages/Backlinks"))
  const GeoPerformance = lazy(() => import("@/pages/GeoPerformance"))
  const Citations = lazy(() => import("@/pages/Citations"))
  const Reports = lazy(() => import("@/pages/Reports"))
  const Competitors = lazy(() => import("@/pages/Competitors"))
  const SerpResearch = lazy(() => import("@/pages/SerpResearch"))
  const Alerts = lazy(() => import("@/pages/Alerts"))
  const AiVisibility = lazy(() => import("@/pages/AiVisibility"))
  // 页面组件与 lucide 的 Settings 图标同名,这里用别名避免冲突
  const SettingsPage = lazy(() => import("@/pages/Settings"))
  import ProjectSelector from "@/components/ProjectSelector"
  import Login from "@/pages/Login"
  import ErrorBoundary from "@/components/ErrorBoundary"
  import { AuthProvider, isAdmin, useAuth } from "@/lib/auth"
  import { ProjectProvider } from "@/lib/project"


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
              {/* 懒加载页面在 chunk 到位前需要一个占位,否则会闪白。
                  这里按"骨架屏"而不是 spinner:AI 任务页面普遍较慢,骨架比转圈更稳定。
                  错误边界放在 main 之内,是为了让**侧边栏与其它路由仍然可用** ——
                  某个页面渲染崩了不该把整个应用带走。 */}
              <ErrorBoundary>
                <Suspense
                  fallback={
                    <div className="flex min-h-[60vh] items-center justify-center">
                      <Loader2 className="size-5 animate-spin text-slate-400" />
                    </div>
                  }
                >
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
                </Suspense>
              </ErrorBoundary>
            </main>
          </div>
      )
    }

    /**
     * 项目上下文必须挂在**登录态之内**。
     *
     * 原先是 main.tsx 里 <ProjectProvider><App/></ProjectProvider>,也就是 AuthProvider 的
     * 外层:ProjectProvider 在挂载那一刻就去请求 /api/projects,而此时还没有会话 →
     * 401 → 它内部 `catch { /* 静默 *\/ }` 吞掉,projects 永远是空数组,于是
     * 「登录后自动选中第一个可见项目」永远不执行,普通成员不带 project_id 的请求
     * 又被后端 ProjectScopeGuard 判 403 —— 正是 project.tsx 注释里想避免的「满屏 403」。
     *
     * 现在:
     * - 未登录时不挂载(不需要项目上下文,也避免白打一次 401);
     * - 登录后按 user.id 作为 key 挂载 → 换用户时整体重挂,不会把上一个用户的
     *   currentProjectId 残留下来(localStorage 里那份也会在列表校验时被清掉)。
     */
    function ProjectScope({ children }: { children: React.ReactNode }) {
      const { user, authenticated, loading } = useAuth()
      if (loading) return null
      if (!authenticated) return <>{children}</>
      return <ProjectProvider key={user?.id ?? "anon"}>{children}</ProjectProvider>
    }

    export default function App() {
      return (
        <BrowserRouter>
          {/* 最外层再套一层:登录页/外壳自身出错时也要有可读的兜底,而不是白屏 */}
          <ErrorBoundary>
            <AuthProvider>
              <ProjectScope>
                <AppShell />
              </ProjectScope>
            </AuthProvider>
          </ErrorBoundary>
        </BrowserRouter>
      )
    }