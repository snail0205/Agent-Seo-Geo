import { BrowserRouter, Routes, Route, NavLink, useLocation } from "react-router-dom"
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
    ChevronDown,
    Library,
    Globe,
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
  import ProjectSelector from "@/components/ProjectSelector"


    interface NavItem {
      to: string
      label: string
      icon: typeof LayoutDashboard
      end?: boolean
      badge?: string
    }

    const OVERVIEW_NAV: NavItem[] = [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
      { to: "/ai-overview", label: "AI Overview", icon: Sparkles, badge: "New" },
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

    export default function App() {
      return (
        <BrowserRouter>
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
              <NavSection title="Manage" items={MANAGE_NAV} />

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

                <button className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors hover:bg-slate-900/[0.04]">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#7E67F6] text-xs font-semibold text-white">
                    ZJB
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold leading-none text-slate-900">ZJB</span>
                    <span className="mt-0.5 block text-[11px] text-slate-400">Pro Plan</span>
                  </span>
                  <ChevronDown className="size-4 shrink-0 text-slate-400" />
                </button>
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
                <Route path="/model-config" element={<ModelConfigCenter />} />
                <Route path="/backlinks" element={<Backlinks />} />
                <Route path="/geo" element={<GeoPerformance />} />
                <Route path="/citations" element={<Citations />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="/competitors" element={<Competitors />} />
                <Route path="/serp" element={<SerpResearch />} />
                <Route path="*" element={<Placeholder />} />
              </Routes>
            </main>
          </div>
        </BrowserRouter>
      )
    }