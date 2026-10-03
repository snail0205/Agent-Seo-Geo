import { Component, type ErrorInfo, type ReactNode } from "react"
import { AlertTriangle, RotateCcw } from "lucide-react"

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

/**
 * 全局错误边界。
 *
 * 此前应用里没有任何错误边界:任意一个页面在渲染期抛异常(最常见的来源是
 * 后端返回了 null 而前端按非空处理 —— tsconfig 没开 strict,类型系统挡不住这类问题),
 * React 会卸载整棵树,用户看到的是**整页白屏**,连刷新按钮之外的线索都没有,
 * 控制台里的堆栈也只有开发者能看到。
 *
 * 有了边界之后:出错的那棵子树被替换成可读的说明 + 「重试」按钮,
 * 侧边栏与其它路由仍然可用,用户能自己切到别的页面继续工作。
 *
 * 刻意不做「自动上报」:这个项目没有前端监控后端,假装上报只会制造"已经处理了"的错觉;
 * 需要时用户可以直接把页面上的错误信息复制给我们。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // 打到控制台,便于开发者/CI 的无头浏览器校验脚本抓取
    console.error("页面渲染出错:", error, info.componentStack)
  }

  private reset = () => {
    this.setState({ error: null })
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <div className="flex min-h-[60vh] flex-col items-center justify-center gap-3">
        <div className="flex size-12 items-center justify-center rounded-2xl bg-red-500/10 text-red-600">
          <AlertTriangle className="size-6" />
        </div>
        <h1 className="text-xl font-semibold text-slate-900">这个页面出错了</h1>
        <p className="max-w-md text-center text-sm text-slate-500">
          页面渲染时抛出了异常,已阻止它影响其它功能。可以先点「重试」,或切换到左侧其它页面继续工作。
        </p>
        <pre className="max-w-lg overflow-auto rounded-lg bg-slate-50 p-3 text-left text-[11px] leading-relaxed text-slate-600 ring-1 ring-slate-200/70">
          {error.message || String(error)}
        </pre>
        <div className="mt-1 flex gap-2">
          <button
            onClick={this.reset}
            className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-[13px] font-medium text-white transition-colors hover:bg-slate-800"
          >
            <RotateCcw className="size-3.5" />
            重试
          </button>
          <button
            onClick={() => window.location.reload()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-50"
          >
            刷新页面
          </button>
        </div>
      </div>
    )
  }
}
