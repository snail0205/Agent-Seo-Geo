import { useState } from "react"
  import { Check, Folder, FolderPlus, Loader2, Pencil, Trash2, X } from "lucide-react"
  import { useProject } from "@/lib/project"

  export default function ProjectSelector() {
    const { projects, loading, currentProjectId, currentProject, setCurrentProjectId, createProject, updateProject, deleteProject } = useProject()
    const [creating, setCreating] = useState(false)
    const [editing, setEditing] = useState(false)
    const [name, setName] = useState("")
    const [domain, setDomain] = useState("")
    const [language, setLanguage] = useState("en")
    const [busy, setBusy] = useState(false)
    const [err, setErr] = useState<string | null>(null)

    function openCreate() {
      setEditing(false)
      setName("")
      setDomain("")
      setLanguage("en")
      setErr(null)
      setCreating(true)
    }
    function openEdit() {
      if (!currentProject) return
      setCreating(false)
      setName(currentProject.name)
      setDomain(currentProject.domain ?? "")
      setLanguage(currentProject.language)
      setErr(null)
      setEditing(true)
    }
    function close() {
      setCreating(false)
      setEditing(false)
      setErr(null)
    }

    async function save() {
      const n = name.trim()
      if (!n || busy) return
      setBusy(true)
      setErr(null)
      try {
        if (creating) await createProject({ name: n, domain: domain.trim() || undefined, language })
        else if (currentProject) await updateProject(currentProject.id, { name: n, domain: domain.trim() || undefined, language })
        close()
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    }

    async function remove() {
      if (!currentProject || busy) return
      if (!window.confirm(`删除项目「${currentProject.name}」？其下关键词/文章/审计/外链将一并删除。`)) return
      setBusy(true)
      setErr(null)
      try {
        await deleteProject(currentProject.id)
        close()
      } catch (e) {
        setErr(e instanceof Error ? e.message : String(e))
      } finally {
        setBusy(false)
      }
    }

    return (
      <div className="rounded-xl bg-white p-3 shadow-sm ring-1 ring-slate-900/5">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-widest text-slate-400">项目</span>
          <button
            onClick={openCreate}
            title="新建项目"
            className="rounded-md p-1 text-slate-400 transition-colors hover:bg-slate-900/[0.05] hover:text-slate-900"
          >
            <FolderPlus className="size-3.5" />
          </button>
        </div>

        {creating || editing ? (
          <div className="space-y-1.5">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="项目名称"
              autoFocus
              className="w-full rounded-md border border-slate-200 px-2 py-1 text-[13px] outline-none focus:border-[#7E67F6]"
            />
            <input
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="域名（可选）"
              className="w-full rounded-md border border-slate-200 px-2 py-1 text-[13px] outline-none focus:border-[#7E67F6]"
            />
            <div className="flex gap-1.5">
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                className="flex-1 rounded-md border border-slate-200 px-1.5 py-1 text-[13px] outline-none focus:border-[#7E67F6]"
              >
                <option value="en">English</option>
                <option value="zh">中文</option>
                <option value="ja">日本語</option>
              </select>
              <button onClick={close} className="rounded-md border border-slate-200 px-2 text-slate-500 hover:bg-slate-50">
                <X className="size-3.5" />
              </button>
              <button
                onClick={save}
                disabled={busy || !name.trim()}
                className="flex items-center gap-1 rounded-md bg-[#7E67F6] px-2 text-white disabled:opacity-40"
              >
                {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              </button>
            </div>
            {editing && (
              <button
                onClick={remove}
                disabled={busy}
                className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-[12px] text-red-600 hover:bg-red-50"
              >
                <Trash2 className="size-3" /> 删除项目
              </button>
            )}
            {err && <p className="text-[11px] text-red-600">{err}</p>}
          </div>
        ) : (
          <>
            <select
              value={currentProjectId ?? ""}
              onChange={(e) => setCurrentProjectId(e.target.value ? Number(e.target.value) : null)}
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[13px] outline-none focus:border-[#7E67F6]"
            >
              <option value="">默认项目</option>
              {loading && <option value="">加载中…</option>}
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {currentProject && (
              <div className="mt-1.5 flex items-center justify-between">
                <span className="flex min-w-0 items-center gap-1 text-[11px] text-slate-400">
                  <Folder className="size-3 shrink-0" />
                  <span className="truncate">{currentProject.domain || "未设置域名"}</span>
                </span>
                <button
                  onClick={openEdit}
                  title="编辑项目"
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-900/[0.05] hover:text-slate-900"
                >
                  <Pencil className="size-3" />
                </button>
              </div>
            )}
          </>
        )}
      </div>
    )
  }