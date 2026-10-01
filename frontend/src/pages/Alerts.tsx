import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import {
  ArrowRight,
  BellRing,
  CircleAlert,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  TriangleAlert,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import { api } from "@/lib/api"
import { useProject } from "@/lib/project"

/** 告警条目级别(接口不会返回 'ok',那是整体状态) */
type ItemLevel = "critical" | "warning" | "info"
/** 整体状态:ok 表示一条告警都没有 */
type OverallLevel = "ok" | ItemLevel

interface AlertItem {
  code: string
  level: ItemLevel
  title: string
  detail: string
  scope: "global" | "project"
  /** 实测值,可能没有 */
  metric?: number | string | null
  /** 触发阈值,可能没有 */
  threshold?: number | string | null
  /** 建议动作 */
  action?: string
  /** 巡检正常项的汇报(如「凭证加密正常」):只展示,不计入整体状态与待处理条数 */
  informational?: boolean
}

interface AlertsResponse {
  generatedAt: string
  level: OverallLevel
  projectId: number | null
  counts: { critical: number; warning: number; info: number }
  total: number
  /** 后端把阈值一并回传,前端才能显示「实测 / 阈值」而不是只丢一个红点 */
  thresholds: {
    failureRatePct: number
    failureRateMinSamples: number
    queueBacklog: number
    lowConfidence: number
  }
  alerts: AlertItem[]
}

/**
 * 可深链的告警码 → 目的地。
 *
 * 只映射 App.tsx 里真实存在的路由(禁止凭空造链接):未列出的 code 只展示建议动作,
 * 不出现「去处理」按钮 —— 点进去 404 比不给入口更糟。
 */
const CODE_ROUTES: Record<string, { to: string; label: string }> = {
  pending_review: { to: "/tasks", label: "任务中心" },
  task_failure_rate: { to: "/tasks", label: "任务中心" },
  queue_backlog: { to: "/tasks", label: "任务中心" },
  no_worker: { to: "/tasks", label: "任务中心" },
  outline_waiting: { to: "/library", label: "文章库" },
  low_confidence_unreviewed: { to: "/library", label: "文章库" },
  disclosure_missing: { to: "/library", label: "文章库" },
  serp_breaker_open: { to: "/keywords", label: "关键词研究" },
}

const LEVEL_META: Record<
  ItemLevel,
  { label: string; icon: typeof ShieldAlert; iconWrap: string; badge: string }
> = {
  critical: {
    label: "严重",
    icon: ShieldAlert,
    iconWrap: "bg-red-50 text-red-600",
    badge: "bg-red-50 text-red-700 ring-red-200/70",
  },
  warning: {
    label: "警告",
    icon: TriangleAlert,
    iconWrap: "bg-amber-50 text-amber-600",
    badge: "bg-amber-50 text-amber-700 ring-amber-200/70",
  },
  info: {
    label: "提示",
    icon: CircleAlert,
    iconWrap: "bg-sky-50 text-sky-600",
    badge: "bg-sky-50 text-sky-700 ring-sky-200/70",
  },
}

const OVERALL_META: Record<
  OverallLevel,
  { label: string; desc: string; icon: typeof ShieldAlert; wrap: string; iconWrap: string }
> = {
  ok: {
    label: "正常",
    desc: "按当前阈值巡检未发现异常,无需人工介入。",
    icon: CheckCircle2,
    wrap: "bg-emerald-50 ring-emerald-200/70",
    iconWrap: "bg-emerald-500/10 text-emerald-600",
  },
  info: {
    label: "提示",
    desc: "有信息级条目待确认,不影响核心链路。",
    icon: CircleAlert,
    wrap: "bg-sky-50 ring-sky-200/70",
    iconWrap: "bg-sky-500/10 text-sky-600",
  },
  warning: {
    label: "警告",
    desc: "存在降级或质量风险,建议尽快处理。",
    icon: TriangleAlert,
    wrap: "bg-amber-50 ring-amber-200/70",
    iconWrap: "bg-amber-500/10 text-amber-600",
  },
  critical: {
    label: "严重",
    desc: "核心链路已受影响,需要立即介入。",
    icon: ShieldAlert,
    wrap: "bg-red-50 ring-red-200/70",
    iconWrap: "bg-red-500/10 text-red-600",
  },
}

const GROUP_ORDER: ItemLevel[] = ["critical", "warning", "info"]

function fmtTime(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
}

function AlertRow({ alert }: { alert: AlertItem }) {
  const meta = LEVEL_META[alert.level]
  const route = CODE_ROUTES[alert.code]
  const Icon = meta.icon
  const hasMetricOrThreshold = alert.metric != null || alert.threshold != null

  return (
    <li className="flex gap-3 p-4">
      <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", meta.iconWrap)}>
        <Icon className="size-4" />
      </span>

      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-semibold text-slate-900">{alert.title}</span>
          <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1", meta.badge)}>
            {meta.label}
          </span>
          <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-500">
            {alert.scope === "project" ? "项目" : "全局"}
          </span>
          <span className="font-mono text-[11px] text-slate-400" title="告警码(机器可读的稳定标识)">
            {alert.code}
          </span>
        </div>

        <p className="text-[13px] leading-relaxed text-slate-600">{alert.detail}</p>

        {hasMetricOrThreshold && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-slate-500">
            {alert.metric != null && (
              <span>
                实测 <span className="font-mono font-semibold text-slate-900">{String(alert.metric)}</span>
              </span>
            )}
            {alert.threshold != null && (
              <span>
                阈值 <span className="font-mono font-semibold text-slate-900">{String(alert.threshold)}</span>
              </span>
            )}
          </p>
        )}

        {alert.action && (
          <p className="text-[12px] text-slate-500">
            <span className="font-medium text-slate-600">建议动作:</span>
            {alert.action}
          </p>
        )}

        {route && (
          <Link
            to={route.to}
            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#7E67F6] hover:underline"
          >
            去处理 · {route.label} <ArrowRight className="size-3" />
          </Link>
        )}
      </div>
    </li>
  )
}

export default function Alerts() {
  const [data, setData] = useState<AlertsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const { currentProjectId } = useProject()

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const q = currentProjectId ? `?project_id=${currentProjectId}` : ""
      const res = await api<AlertsResponse | null>(`/api/alerts${q}`)
      if (!res) {
        setData(null)
        setError("接口未返回告警数据")
        return
      }
      setData(res)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId])

  const grouped = useMemo(() => {
    // 巡检正常项不进告警分组,单独展示 —— 它们不是待办,混进来会让「正常」态看着像有问题
    const items = (data?.alerts ?? []).filter((a) => !a.informational)
    return GROUP_ORDER.map((level) => ({
      level,
      items: items.filter((a) => a.level === level),
    })).filter((g) => g.items.length > 0)
  }, [data])

  const informational = useMemo(() => (data?.alerts ?? []).filter((a) => a.informational), [data])

  const meta = data ? OVERALL_META[data.level] : null
  const StatusIcon = meta?.icon ?? BellRing

  const countCards: { label: string; value: number; cls: string }[] = data
    ? [
        { label: "严重", value: data.counts.critical, cls: "text-red-600" },
        { label: "警告", value: data.counts.warning, cls: "text-amber-600" },
        { label: "提示", value: data.counts.info, cls: "text-sky-600" },
      ]
    : []

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">告警中心</h1>
          <p className="mt-1 text-sm text-slate-500">
            按阈值巡检任务队列 / AI 服务 / 凭证存储 / 项目内容状态,列出当前需要人工处理的条目
            {currentProjectId ? "(含当前项目维度)" : "(未选择项目,仅显示全局条目)"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {data && (
            <p className="text-[12px] text-slate-400">
              最近采集时间 <span className="font-mono text-slate-500">{fmtTime(data.generatedAt)}</span>
            </p>
          )}
          <button
            onClick={load}
            disabled={loading}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="size-4 animate-spin text-slate-400" />
            ) : (
              <RefreshCw className="size-4 text-slate-400" />
            )}
            刷新
          </button>
        </div>
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 ring-1 ring-red-100">
          加载失败: {error}
        </p>
      )}

      {loading && !data && (
        <Card className="ring-slate-900/5">
          <CardContent className="flex items-center justify-center gap-2 py-16 text-sm text-slate-400">
            <Loader2 className="size-4 animate-spin" /> 正在采集告警…
          </CardContent>
        </Card>
      )}

      {data && meta && (
        <>
          {/* 整体状态:颜色 + 文案都由接口返回的 level 决定,不本地猜测 */}
          <div className={cn("flex flex-wrap items-center gap-4 rounded-xl px-4 py-3.5 ring-1", meta.wrap)}>
            <span className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl", meta.iconWrap)}>
              <StatusIcon className="size-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-slate-900">
                当前状态:{meta.label}
                <span className="ml-2 text-[13px] font-normal text-slate-500">待处理 {data.total} 条</span>
              </p>
              <p className="mt-0.5 text-[12px] text-slate-500">
                {data.total === 0 ? "当前没有需要处理的告警" : meta.desc}
              </p>
            </div>
            <div className="flex items-center gap-4">
              {countCards.map((c) => (
                <div key={c.label} className="text-center">
                  <p className="text-[11px] uppercase tracking-wide text-slate-400">{c.label}</p>
                  <p className={cn("text-xl font-semibold tabular-nums", c.cls)}>{c.value}</p>
                </div>
              ))}
            </div>
          </div>

          {data.total === 0 && (
            <Card className="ring-slate-900/5">
              <CardContent className="flex flex-col items-center justify-center gap-3 py-16">
                <CheckCircle2 className="size-8 text-emerald-500/70" />
                <p className="text-sm font-medium text-slate-600">当前没有需要处理的告警</p>
                <p className="max-w-md text-center text-xs text-slate-400">
                  告警都是从既有事实现算的:任务失败率、队列水位、AI 服务可达性、凭证加密状态、项目内待审核与披露缺口。
                  状态一旦变差,这里会立刻出现条目;变好后条目会自己消失。
                </p>
              </CardContent>
            </Card>
          )}

          {grouped.map((group) => {
            const gm = LEVEL_META[group.level]
            const GroupIcon = gm.icon
            return (
              <Card key={group.level} className="ring-slate-900/5">
                <CardHeader className="flex flex-row items-center justify-between gap-2">
                  <CardTitle className="flex items-center gap-2">
                    <span className={cn("flex size-6 items-center justify-center rounded-md", gm.iconWrap)}>
                      <GroupIcon className="size-3.5" />
                    </span>
                    {gm.label}告警
                  </CardTitle>
                  <span className="text-[12px] text-slate-400">{group.items.length} 条</span>
                </CardHeader>
                <CardContent className="px-0">
                  <ul className="divide-y divide-slate-100 border-t border-slate-100">
                    {group.items.map((a) => (
                      <AlertRow key={a.code} alert={a} />
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )
          })}

          {/* 巡检正常项:不是待办,但要让运维看得到(否则只能去翻启动日志) */}
          {informational.length > 0 && (
            <Card className="ring-slate-900/5">
              <CardHeader className="flex flex-row items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2">
                  <span className="flex size-6 items-center justify-center rounded-md bg-emerald-500/10 text-emerald-600">
                    <CheckCircle2 className="size-3.5" />
                  </span>
                  巡检正常项
                </CardTitle>
                <span className="text-[12px] text-slate-400">{informational.length} 条</span>
              </CardHeader>
              <CardContent className="px-0">
                <ul className="divide-y divide-slate-100 border-t border-slate-100">
                  {informational.map((a) => (
                    <AlertRow key={a.code} alert={a} />
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}

          {/* 阈值口径:让人知道这些告警是按什么标准判出来的 */}
          <Card className="ring-slate-900/5">
            <CardHeader>
              <CardTitle>告警阈值</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2 text-[12px] text-slate-500 sm:grid-cols-2 lg:grid-cols-4">
              <p>
                任务失败率 ≥{" "}
                <span className="font-mono font-medium text-slate-900">{data.thresholds.failureRatePct}%</span>
                <span className="text-slate-400">(样本 ≥ {data.thresholds.failureRateMinSamples})</span>
              </p>
              <p>
                队列积压 &gt;{" "}
                <span className="font-mono font-medium text-slate-900">{data.thresholds.queueBacklog}</span>
                <span className="text-slate-400"> 个待执行任务</span>
              </p>
              <p>
                低可信度 ≤{" "}
                <span className="font-mono font-medium text-slate-900">{data.thresholds.lowConfidence}</span>
                <span className="text-slate-400"> 分</span>
              </p>
              <p className="text-slate-400">
                统计口径以接口实时回传为准;阈值在后端为具名常量,调整后这里会自动同步。
              </p>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
