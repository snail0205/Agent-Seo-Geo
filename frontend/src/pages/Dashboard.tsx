import { useState } from "react"
  import {
    Area,
    AreaChart,
    CartesianGrid,
    Cell,
    Pie,
    PieChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
  } from "recharts"
  import {
    Sparkles,
    MousePointerClick,
    MessageSquare,
    Hash,
    TrendingUp,
    TrendingDown,
    CalendarDays,
    ChevronDown,
    Share,
    ArrowRight,
    Plus,
    CheckCircle2,
    Link2,
    Search,
  } from "lucide-react"
  import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
  import { cn } from "@/lib/utils"

  const KPIS = [
    { label: "AI Visibility Score", value: "78", delta: "+12%", up: true, icon: Sparkles, iconBg: "bg-[#7E67F6]/10 text-[#7E67F6]" },
    { label: "Total Organic Clicks", value: "24.6K", delta: "+18.3%", up: true, icon: MousePointerClick, iconBg: "bg-emerald-500/10 text-emerald-600" },
    { label: "GEOMentions", value: "1.2K", delta: "+21.7%", up: true, icon: MessageSquare, iconBg: "bg-sky-500/10 text-sky-600" },
    { label: "Tracked Keywords", value: "3,842", delta: "-9.5%", up: false, icon: Hash, iconBg: "bg-amber-500/10 text-amber-600" },
  ]

  const RANGES = ["7D", "30D", "90D", "1Y"]

  const TREND = [
    { date: "Jul 22", ai: 62, organic: 48 },
    { date: "Jul 29", ai: 66, organic: 51 },
    { date: "Aug 5", ai: 70, organic: 55 },
    { date: "Aug 12", ai: 74, organic: 53 },
    { date: "Aug 19", ai: 78, organic: 58 },
  ]

  const REGIONS = [
    { name: "United States", value: 42, color: "#7E67F6" },
    { name: "Canada", value: 12, color: "#9B8AFB" },
    { name: "United Kingdom", value: 8, color: "#B9ACFD" },
    { name: "Australia", value: 6, color: "#D3CCFF" },
    { name: "Germany", value: 5, color: "#E3E0FB" },
    { name: "Others", value: 27, color: "#E2E8F0" },
  ]

  const KEYWORD_TABS = ["All", "AI Overview", "Top 3", "Top 10", "New"]

  const KEYWORDS = [
    { keyword: "luxury bags online", intent: "Commercial", pos: 2, dir: "up" as const, ai: true, clicks: "2.4K", delta: "+15%" },
    { keyword: "authentic designer bags", intent: "Commercial", pos: 3, dir: "up" as const, ai: true, clicks: "1.8K", delta: "+23%" },
    { keyword: "hermes kelly price", intent: "Informational", pos: 4, dir: "up" as const, ai: true, clicks: "1.1K", delta: "-8%" },
    { keyword: "best luxury handbags", intent: "Commercial", pos: 7, dir: "up" as const, ai: true, clicks: "892", delta: "+31%" },
    { keyword: "chanel classic flap", intent: "Transactional", pos: 3, dir: "down" as const, ai: false, clicks: "643", delta: "-2%" },
  ]

  const CONTENTS = [
    { title: "Best Luxury Bags Under $3000", type: "Blog Post", status: "Ready to Publish", score: 96 },
    { title: "Hermes Bag Authentication Guide", type: "Guide", status: "In Progress", score: 87 },
    { title: "Luxury Bag Care Tips", type: "Blog Post", status: "Draft", score: 72 },
    { title: "2026 Luxury Market Trends", type: "Report", status: "Researching", score: 0 },
  ]

  const ACTIVITY = [
    { icon: Sparkles, iconBg: "bg-[#7E67F6]/10 text-[#7E67F6]", text: "AI Overview mention increased", sub: "“luxury bags online”", time: "2h ago" },
    { icon: Link2, iconBg: "bg-emerald-500/10 text-emerald-600", text: "Backlink from vogue.com detected", sub: undefined, time: "5h ago" },
    { icon: Search, iconBg: "bg-sky-500/10 text-sky-600", text: "New keyword opportunity found", sub: "“quiet luxury bags”", time: "1d ago" },
    { icon: CheckCircle2, iconBg: "bg-amber-500/10 text-amber-600", text: "Technical issue resolved", sub: "duplicate meta tags", time: "2d ago" },
  ]

  const INTEGRATIONS = [
    { name: "Google Search Console", abbr: "G", bg: "bg-blue-600" },
    { name: "GA4", abbr: "GA", bg: "bg-orange-500" },
    { name: "Semrush", abbr: "S", bg: "bg-[#FF642D]" },
    { name: "Ahrefs", abbr: "A", bg: "bg-[#7E67F6]" },
    { name: "OpenAI", abbr: "O", bg: "bg-emerald-600" },
  ]

  function ChartTooltip({
    active,
    payload,
    label,
  }: {
    active?: boolean
    payload?: Array<Record<string, unknown> & { name?: string; value?: number; dataKey?: string }>
    label?: string
  }) {
    if (!active || !payload?.length) return null
    return (
      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
        {label && <p className="mb-1 font-semibold text-slate-900">{label}</p>}
        {payload.map((p) => {
          const item = p as unknown as {
            name?: string
            value?: number
            stroke?: string
            fill?: string
            payload?: { color?: string }
          }
          const dotColor = item.payload?.color ?? item.stroke ?? item.fill ?? "#94A3B8"
          return (
            <p key={item.name} className="flex items-center justify-between gap-3 text-slate-500">
              <span className="flex items-center gap-1.5">
                <span className="size-1.5 rounded-full" style={{ background: dotColor }} />
                {item.name}
              </span>
              <span className="font-medium text-slate-900">{item.value}</span>
            </p>
          )
        })}
      </div>
    )
  }

  export default function Dashboard() {
    const [range, setRange] = useState("7D")
    const [scope, setScope] = useState("world")
    const [kwTab, setKwTab] = useState("All")

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Good evening, <span className="text-[#7E67F6]">ZJB</span>
            </h1>
            <p className="mt-1 text-sm text-slate-500">
              Here's how your SEO performance is trending across AI and Search.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 shadow-sm
  transition-colors hover:bg-slate-50">
              <CalendarDays className="size-4 text-slate-400" />
              Aug 15 - Aug 21, 2026
              <ChevronDown className="size-3.5 text-slate-400" />
            </button>
            <button className="flex items-center gap-2 rounded-lg bg-[#7E67F6] px-3 py-2 text-[13px] font-medium text-white shadow-sm transition-colors
  hover:bg-[#6a53ee]">
              <Share className="size-4" />
              Share
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {KPIS.map((k) => (
            <Card key={k.label} className="ring-slate-900/5">
              <CardContent className="space-y-3 py-4">
                <div className="flex items-center justify-between">
                  <p className="text-[13px] font-medium text-slate-500">{k.label}</p>
                  <span className={cn("flex size-8 items-center justify-center rounded-lg", k.iconBg)}>
                    <k.icon className="size-4" />
                  </span>
                </div>
                <p className="text-3xl font-semibold tracking-tight text-slate-900">{k.value}</p>
                <div className="flex items-center gap-1.5 text-xs">
                  <span
                    className={cn(
                      "flex items-center gap-0.5 font-semibold",
                      k.up ? "text-emerald-500" : "text-red-400",
                    )}
                  >
                    {k.up ? <TrendingUp className="size-3.5" /> : <TrendingDown className="size-3.5" />}
                    {k.delta}
                  </span>
                  <span className="text-slate-400">vs last 7 days</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2 ring-slate-900/5">
            <CardHeader>
              <div className="flex w-full flex-wrap items-center justify-between gap-3">
                <CardTitle>AI &amp; Search Visibility Trend</CardTitle>
                <div className="flex flex-wrap items-center gap-3">
                  <div className="hidden items-center gap-3 text-xs text-slate-500 sm:flex">
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-[#7E67F6]" />AI Visibility Score
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-slate-300" />Organic Visibility
                    </span>
                  </div>
                  <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium text-slate-500">
                    {RANGES.map((r) => (
                      <button
                        key={r}
                        onClick={() => setRange(r)}
                        className={cn(
                          "rounded-md px-2 py-1 transition-colors",
                          range === r ? "bg-slate-900 text-white" : "hover:text-slate-900",
                        )}
                      >
                        {r}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={TREND} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <defs>
                      <linearGradient id="aiFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#7E67F6" stopOpacity={0.25} />
                        <stop offset="100%" stopColor="#7E67F6" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="organicFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#CBD5E1" stopOpacity={0.25} />
                        <stop offset="100%" stopColor="#CBD5E1" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#EEF0F6" vertical={false} />
                    <XAxis
                      dataKey="date"
                      tickLine={false}
                      axisLine={false}
                      tick={{ fontSize: 12, fill: "#94A3B8" }}
                      dy={6}
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      tick={{ fontSize: 12, fill: "#94A3B8" }}
                      width={40}
                    />
                    <Tooltip content={<ChartTooltip />} />
                    <Area
                      type="monotone"
                      dataKey="organic"
                      name="Organic Visibility"
                      stroke="#CBD5E1"
                      strokeWidth={2}
                      fill="url(#organicFill)"
                    />
                    <Area
                      type="monotone"
                      dataKey="ai"
                      name="AI Visibility Score"
                      stroke="#7E67F6"
                      strokeWidth={2}
                      fill="url(#aiFill)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card className="lg:col-span-1 ring-slate-900/5">
            <CardHeader>
              <div className="flex w-full items-center justify-between">
                <CardTitle>Top Performing Regions</CardTitle>
                <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium text-slate-500">
                  {["world", "us"].map((s) => (
                    <button
                      key={s}
                      onClick={() => setScope(s)}
                      className={cn(
                        "rounded-md px-2 py-0.5 capitalize transition-colors",
                        scope === s ? "bg-slate-900 text-white" : "hover:text-slate-900",
                      )}
                    >
                      {s === "us" ? "US" : "World"}
                    </button>
                  ))}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              <div className="relative mx-auto h-40 w-40">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={REGIONS}
                      dataKey="value"
                      nameKey="name"
                      innerRadius={52}
                      outerRadius={72}
                      paddingAngle={2}
                      strokeWidth={0}
                    >
                      {REGIONS.map((r) => (
                        <Cell key={r.name} fill={r.color} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[11px] text-slate-400">Total</span>
                  <span className="text-xl font-semibold text-slate-900">1.2K</span>
                </div>
              </div>
              <ul className="mt-4 space-y-1.5">
                {REGIONS.map((r) => (
                  <li key={r.name} className="flex items-center gap-2 text-[13px]">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: r.color }} />
                    <span className="text-slate-500">{r.name}</span>
                    <span className="ml-auto font-semibold text-slate-900">{r.value}%</span>
                  </li>
                ))}
              </ul>
              <button className="mt-4 flex w-full items-center justify-center gap-1 rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-600
  transition-colors hover:bg-slate-50">
                View full report <ArrowRight className="size-3.5" />
              </button>
            </CardContent>
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <Card className="xl:col-span-6 ring-slate-900/5">
            <CardHeader>
              <div className="flex w-full flex-wrap items-center justify-between gap-3">
                <CardTitle>Top Keywords Performance</CardTitle>
                <button className="flex items-center gap-1 text-xs font-medium text-[#7E67F6] transition-colors hover:underline">
                  View all keywords <ArrowRight className="size-3.5" />
                </button>
              </div>
            </CardHeader>
            <CardContent className="px-0">
              <div className="flex flex-wrap gap-1.5 px-5 pb-3">
                {KEYWORD_TABS.map((t) => (
                  <button
                    key={t}
                    onClick={() => setKwTab(t)}
                    className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                      kwTab === t
                        ? "bg-[#7E67F6]/10 text-[#7E67F6]"
                        : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                    )}
                  >
                    {t}
                  </button>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-y border-slate-100 text-left text-[11px] uppercase tracking-wide text-slate-400">
                      <th className="px-5 py-2 font-medium">Keyword</th>
                      <th className="px-3 py-2 font-medium">Intent</th>
                      <th className="px-3 py-2 font-medium">Pos.</th>
                      <th className="px-3 py-2 font-medium">AI Overview</th>
                      <th className="px-5 py-2 text-right font-medium">Clicks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {KEYWORDS.map((k) => (
                      <tr key={k.keyword} className="transition-colors hover:bg-slate-50/70">
                        <td className="px-5 py-2.5 font-medium text-slate-900">{k.keyword}</td>
                        <td className="px-3 py-2.5">
                          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                            {k.intent}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="flex items-center gap-1 font-semibold text-slate-900">
                            {k.pos}
                            {k.dir === "up" ? (
                              <TrendingUp className="size-3.5 text-emerald-500" />
                            ) : (
                              <TrendingDown className="size-3.5 text-red-400" />
                            )}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          {k.ai ? (
                            <span className="flex items-center gap-1 text-[#7E67F6]">
                              <Sparkles className="size-3.5" />Yes
                            </span>
                          ) : (
                            <span className="text-slate-400">No</span>
                          )}
                        </td>
                        <td className="px-5 py-2.5 text-right">
                          <span className="font-semibold text-slate-900">{k.clicks}</span>
                          <span
                            className={cn(
                              "ml-2 text-[11px] font-medium",
                              k.delta.startsWith("+") ? "text-emerald-500" : "text-red-400",
                            )}
                          >
                            {k.delta}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <Card className="xl:col-span-3 ring-slate-900/5">
            <CardHeader>
              <div className="flex w-full items-center justify-between">
                <CardTitle>AI Content &amp; Tasks</CardTitle>
                <button className="text-xs font-medium text-[#7E67F6] transition-colors hover:underline">
                  View all
                </button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {CONTENTS.map((c) => (
                <div
                  key={c.title}
                  className="flex items-center gap-3 rounded-xl border border-slate-100 p-3 transition-colors hover:border-slate-200"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-medium text-slate-900">{c.title}</p>
                    <p className="mt-0.5 truncate text-[11px] text-slate-400">
                      {c.type} · {c.status}
                    </p>
                  </div>
                  {c.score > 0 && (
                    <span className="flex size-9 shrink-0 flex-col items-center justify-center rounded-lg bg-[#7E67F6]/10 text-[#7E67F6]">
                      <span className="text-[13px] font-bold leading-none">{c.score}</span>
                      <span className="text-[9px] leading-tight opacity-70">/100</span>
                    </span>
                  )}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card className="xl:col-span-3 ring-slate-900/5">
            <CardHeader>
              <div className="flex w-full items-center justify-between">
                <CardTitle>Recent Activity</CardTitle>
                <button className="text-xs font-medium text-[#7E67F6] transition-colors hover:underline">
                  View all
                </button>
              </div>
            </CardHeader>
            <CardContent>
              <ul className="space-y-1">
                {ACTIVITY.map((a) => (
                  <li key={a.text} className="flex gap-3 py-2">
                    <span
                      className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg", a.iconBg)}
                    >
                      <a.icon className="size-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-slate-800">{a.text}</p>
                      {a.sub && <p className="truncate text-xs text-slate-400">{a.sub}</p>}
                      <p className="mt-0.5 text-[11px] text-slate-400">{a.time}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        <Card className="ring-slate-900/5">
          <CardHeader>
            <div className="flex w-full flex-wrap items-center justify-between gap-3">
              <CardTitle>Connected Integrations</CardTitle>
              <button className="flex items-center gap-1 rounded-lg border border-dashed border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-600
  transition-colors hover:border-[#7E67F6] hover:text-[#7E67F6]">
                <Plus className="size-3.5" /> Add Integration
              </button>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              {INTEGRATIONS.map((i) => (
                <div key={i.name} className="flex items-center gap-2.5 rounded-xl border border-slate-100 p-3">
                  <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white", i.bg)}>
                    {i.abbr}
                  </span>
                  <span className="truncate text-[13px] font-medium text-slate-700">{i.name}</span>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    )
  }