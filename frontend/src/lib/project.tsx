import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react"
  import { api } from "@/lib/api"

  export interface ProjectRow {
    id: number
    name: string
    domain: string | null
    language: string
    createdAt: string
  }

  const STORAGE_KEY = "seogeo.currentProjectId"

  interface ProjectCtx {
    projects: ProjectRow[]
    loading: boolean
    currentProjectId: number | null
    currentProject: ProjectRow | null
    setCurrentProjectId: (id: number | null) => void
    refresh: () => Promise<void>
    createProject: (dto: { name: string; domain?: string; language?: string }) => Promise<ProjectRow>
    updateProject: (id: number, dto: { name?: string; domain?: string; language?: string }) => Promise<ProjectRow>
    deleteProject: (id: number) => Promise<void>
  }

  const Ctx = createContext<ProjectCtx | null>(null)

  export function ProjectProvider({ children }: { children: ReactNode }) {
    const [projects, setProjects] = useState<ProjectRow[]>([])
    const [loading, setLoading] = useState(false)
    const [currentProjectId, setCurrentProjectIdState] = useState<number | null>(() => {
      const n = Number(localStorage.getItem(STORAGE_KEY))
      return Number.isInteger(n) && n > 0 ? n : null
    })

    const refresh = useCallback(async () => {
      setLoading(true)
      try {
        setProjects(await api<ProjectRow[]>("/api/projects"))
      } catch {
        /* 静默：项目列表失败不阻塞页面 */
      } finally {
        setLoading(false)
      }
    }, [])

    useEffect(() => {
      refresh()
    }, [refresh])

    // 本地存储的 id 已不存在时清掉;projects 为空说明列表尚未加载(或确无项目),
    // 此时不能判定 id 失效,否则首次渲染(F5)会把合法 id 误清。
    useEffect(() => {
      if (
        projects.length > 0 &&
        !loading &&
        currentProjectId != null &&
        !projects.some((p) => p.id === currentProjectId)
      ) {
        setCurrentProjectIdState(null)
        localStorage.removeItem(STORAGE_KEY)
      }
    }, [projects, loading, currentProjectId])

    /**
     * 没选项目时自动选中第一个可见项目。
     * 项目级 ACL 生效后,不带 project_id 的业务请求会被后端拒绝 —— 首次登录或换了浏览器
     * (localStorage 为空)就会看到满屏 403。自动选中能让新用户一进来就是可用状态。
     */
    useEffect(() => {
      if (loading || currentProjectId != null || projects.length === 0) return
      setCurrentProjectIdState(projects[0].id)
      localStorage.setItem(STORAGE_KEY, String(projects[0].id))
    }, [loading, currentProjectId, projects])

    const setCurrentProjectId = useCallback((id: number | null) => {
      setCurrentProjectIdState(id)
      if (id == null) localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, String(id))
    }, [])

    const currentProject = useMemo(
      () => projects.find((p) => p.id === currentProjectId) ?? null,
      [projects, currentProjectId],
    )

    const createProject = useCallback(
      async (dto: { name: string; domain?: string; language?: string }) => {
        const created = await api<ProjectRow>("/api/projects", { method: "POST", body: JSON.stringify(dto) })
        await refresh()
        setCurrentProjectId(created.id)
        return created
      },
      [refresh, setCurrentProjectId],
    )

    const updateProject = useCallback(
      async (id: number, dto: { name?: string; domain?: string; language?: string }) => {
        const updated = await api<ProjectRow>(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(dto) })
        await refresh()
        return updated
      },
      [refresh],
    )

    const deleteProject = useCallback(
      async (id: number) => {
        await api(`/api/projects/${id}`, { method: "DELETE" })
        await refresh()
        setCurrentProjectIdState((cur) => {
          const next = cur === id ? null : cur
          if (next == null) localStorage.removeItem(STORAGE_KEY)
          return next
        })
      },
      [refresh],
    )

    const value = useMemo(
      () => ({
        projects,
        loading,
        currentProjectId,
        currentProject,
        setCurrentProjectId,
        refresh,
        createProject,
        updateProject,
        deleteProject,
      }),
      [projects, loading, currentProjectId, currentProject, setCurrentProjectId, refresh, createProject, updateProject, deleteProject],
    )

    return <Ctx.Provider value={value}>{children}</Ctx.Provider>
  }

  export function useProject(): ProjectCtx {
    const ctx = useContext(Ctx)
    if (!ctx) throw new Error("useProject 必须在 <ProjectProvider> 内使用")
    return ctx
  }
