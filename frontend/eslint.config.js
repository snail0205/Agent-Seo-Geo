import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      /**
       * set-state-in-effect 降级为 warn。
       *
       * 它来自 react-hooks v7 面向 React Compiler 的新规则,会在「effect 里调一个
       * 内部 setState 的加载函数」时报警 —— 而这正是本项目 17 个页面统一的取数写法
       * (`useEffect(() => { load() }, [deps])`),React 官方文档也认可这种模式。
       * 全量改造(把每个 load 包成 useCallback 再重排 effect)收益有限、回归面很大,
       * 所以先降级为警告:lint 进 CI 后仍然会在日志里逐条列出来,但不会让流水线
       * 因为一个"风格建议"长期变红 —— 长期变红的检查等于没有检查。
       *
       * 真正的正确性规则(exhaustive-deps / rules-of-hooks)保持 error 级别不变。
       */
      'react-hooks/set-state-in-effect': 'warn',

      /**
       * react-refresh/only-export-components 同样降级为 warn。
       * 它只影响开发期 HMR 的粒度(文件同时导出组件与常量/工具函数时,该文件的热更新
       * 会退化成整页刷新),不影响任何运行时行为。本项目多处刻意这样做:
       * lib/auth.tsx 同时导出 AuthProvider 与 useAuth/isAdmin,页面文件导出与组件
       * 强耦合的常量表。为了满足这条规则去拆文件,只会把逻辑切得更碎。
       */
      'react-refresh/only-export-components': 'warn',

      /**
       * preserve-manual-memoization 也降级为 warn。
       *
       * 这条来自 react-hooks v7 内置的 React Compiler 集成,报告的是"编译器没能保留
       * 手写的 useMemo"。但本项目**没有启用 React Compiler**:vite.config.ts 只挂了
       * @vitejs/plugin-react 与 tailwindcss,package.json 也没有装
       * babel-plugin-react-compiler(只在 lock 文件里作为可选 peer 出现过)。
       * 也就是说这条规则在描述一次根本不会发生的编译优化,对运行时零影响 ——
       * 让它当 error 会把整个 lint 卡死在一个无效信号上。
       * 哪天真的接入 React Compiler 了,再把这条恢复成 error 才有意义。
       */
      'react-hooks/preserve-manual-memoization': 'warn',
    },
  },
])
