import { Fragment, useEffect, useMemo, useState } from "react"
  import { Button } from "@/components/ui/button"
  import { Input } from "@/components/ui/input"
  import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
  import { Check, Loader2, Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react"
  import { cn } from "@/lib/utils"
  import { api } from "@/lib/api"

  interface ModelConfig {
    id: number
    provider: string
    modelName: string
    baseUrl: string | null
    apiKey: string | null
    capability: string
    temperature: number | null
    maxTokens: number | null
    isDefault: boolean
    isActive: boolean
    createdAt: string
  }

  interface FormState {
    provider: string
    model_name: string
    base_url: string
    api_key: string
    capability: string
    temperature: string
    max_tokens: string
    is_default: boolean
    is_active: boolean
  }

  const EMPTY_FORM: FormState = {
    provider: "",
    model_name: "",
    base_url: "",
    api_key: "",
    capability: "chat",
    temperature: "0.7",
    max_tokens: "2048",
    is_default: false,
    is_active: true,
  }

  const FILTERS = [
    { value: "all", label: "全部" },
    { value: "chat", label: "对话" },
    { value: "embed", label: "向量" },
  ]

  const PROVIDER_STYLE: Record<string, string> = {
    ollama: "bg-[#7E67F6]/10 text-[#7E67F6]",
    openai: "bg-emerald-500/10 text-emerald-600",
    openrouter: "bg-sky-500/10 text-sky-600",
    deepseek: "bg-blue-500/10 text-blue-600",
    qwen: "bg-amber-500/10 text-amber-600",
  }

  function formFromRow(r: ModelConfig): FormState {
    return {
      provider: r.provider,
      model_name: r.modelName,
      base_url: r.baseUrl ?? "",
      api_key: r.apiKey ?? "",
      capability: r.capability,
      temperature: r.temperature != null ? String(r.temperature) : "0.7",
      max_tokens: r.maxTokens != null ? String(r.maxTokens) : "2048",
      is_default: r.isDefault,
      is_active: r.isActive,
    }
  }

  function ConfigForm({ form, onChange }: { form: FormState; onChange: (f: FormState) => void }) {
    const set = (patch: Partial<FormState>) => onChange({ ...form, ...patch })
    return (
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">
          <span className="text-xs text-slate-400">Provider</span>
          <Input className="mt-1" placeholder="ollama / openai / openrouter / deepseek / qwen" value={form.provider} onChange={(e) => set({ provider:
  e.target.value })} />
        </label>
        <label className="text-sm">
          <span className="text-xs text-slate-400">模型名称</span>
          <Input className="mt-1" placeholder="如 qwen3.5:0.8b" value={form.model_name} onChange={(e) => set({ model_name: e.target.value })} />
        </label>
        <label className="text-sm">
          <span className="text-xs text-slate-400">能力</span>
          <select className="mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm" value={form.capability} onChange={(e) => set({ capability:
  e.target.value })}>
            <option value="chat">对话 chat</option>
            <option value="embed">向量 embed</option>
          </select>
        </label>
        <label className="text-sm">
          <span className="text-xs text-slate-400">Base URL</span>
          <Input className="mt-1" placeholder="http://localhost:11434" value={form.base_url} onChange={(e) => set({ base_url: e.target.value })} />
        </label>
        <label className="text-sm">
          <span className="text-xs text-slate-400">API Key(外部模型需要)</span>
          <Input className="mt-1" placeholder="sk-..." value={form.api_key} onChange={(e) => set({ api_key: e.target.value })} />
        </label>
        <label className="text-sm">
          <span className="text-xs text-slate-400">Temperature</span>
          <Input className="mt-1" type="number" step="0.1" min="0" max="2" value={form.temperature} onChange={(e) => set({ temperature: e.target.value })} />
        </label>
        <label className="text-sm">
          <span className="text-xs text-slate-400">Max Tokens</span>
          <Input className="mt-1" type="number" min="1" value={form.max_tokens} onChange={(e) => set({ max_tokens: e.target.value })} />
        </label>
        <div className="flex items-end gap-4 pb-1">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.is_default} onChange={(e) => set({ is_default: e.target.checked })} />
            设为默认
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.is_active} onChange={(e) => set({ is_active: e.target.checked })} />
            启用
          </label>
        </div>
      </div>
    )
  }

  export default function ModelConfigCenter() {
    const [configs, setConfigs] = useState<ModelConfig[]>([])
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    const [filter, setFilter] = useState("all")
    const [showAdd, setShowAdd] = useState(false)
    const [editingId, setEditingId] = useState<number | null>(null)
    const [addForm, setAddForm] = useState<FormState>(EMPTY_FORM)
    const [editForms, setEditForms] = useState<Record<number, FormState>>({})
    const [saving, setSaving] = useState(false)

    async function load() {
      try {
        const data = await api<ModelConfig[]>("/api/model-configs")
        setConfigs(data)
        setError(null)
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setLoading(false)
      }
    }

    useEffect(() => {
      load()
    }, [])

    const filtered = useMemo(() => {
      if (filter === "all") return configs
      return configs.filter((c) => c.capability === filter)
    }, [configs, filter])

    function startEdit(row: ModelConfig) {
      setEditingId(row.id)
      setEditForms((prev) => ({ ...prev, [row.id]: formFromRow(row) }))
    }

    async function createConfig() {
      setSaving(true)
      setError(null)
      try {
        await api("/api/model-configs", {
          method: "POST",
          body: JSON.stringify({
            ...addForm,
            temperature: addForm.temperature ? Number(addForm.temperature) : undefined,
            max_tokens: addForm.max_tokens ? Number(addForm.max_tokens) : undefined,
          }),
        })
        setShowAdd(false)
        setAddForm(EMPTY_FORM)
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setSaving(false)
      }
    }

    async function saveConfig(id: number) {
      const form = editForms[id]
      if (!form) return
      setSaving(true)
      setError(null)
      try {
        await api(`/api/model-configs/${id}`, {
          method: "PATCH",
          body: JSON.stringify({
            ...form,
            temperature: form.temperature ? Number(form.temperature) : undefined,
            max_tokens: form.max_tokens ? Number(form.max_tokens) : undefined,
          }),
        })
        setEditingId(null)
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setSaving(false)
      }
    }

    async function deleteConfig(id: number) {
      if (!window.confirm("确认删除该模型配置？")) return
      try {
        await api(`/api/model-configs/${id}`, { method: "DELETE" })
        setEditingId(null)
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }

    async function setDefault(id: number) {
      try {
        await api(`/api/model-configs/${id}`, { method: "PATCH", body: JSON.stringify({ is_default: true }) })
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }

    async function toggleActive(row: ModelConfig) {
      try {
        await api(`/api/model-configs/${row.id}`, { method: "PATCH", body: JSON.stringify({ is_active: !row.isActive }) })
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      }
    }

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">模型配置中心</h1>
            <p className="text-muted-foreground mt-1">
              管理 Ollama 与外部模型 Provider,配置默认聊天/向量模型、调用参数与启用开关
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={load} disabled={loading}>
              {loading ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <RefreshCw className="mr-1 size-3.5" />}
              刷新
            </Button>
            <Button size="sm" onClick={() => setShowAdd((v) => !v)}>
              <Plus className="mr-1 size-3.5" /> 新增配置
            </Button>
          </div>
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}

        {showAdd && (
          <Card>
            <CardHeader><CardTitle>新增模型配置</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <ConfigForm form={addForm} onChange={setAddForm} />
              <div className="flex gap-2">
                <Button size="sm" onClick={createConfig} disabled={saving || !addForm.provider || !addForm.model_name}>
                  {saving ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Check className="mr-1 size-3.5" />}
                  保存
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setShowAdd(false); setAddForm(EMPTY_FORM) }}>
                  <X className="mr-1 size-3.5" /> 取消
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CardTitle>模型列表</CardTitle>
              <div className="flex gap-1.5">
                {FILTERS.map((f) => (
                  <button
                    key={f.value}
                    onClick={() => setFilter(f.value)}
                    className={cn(
                      "rounded-full px-2.5 py-1 text-xs font-medium transition-colors",
                      filter === f.value ? "bg-[#7E67F6]/10 text-[#7E67F6]" : "text-slate-500 hover:bg-slate-100 hover:text-slate-900",
                    )}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="px-0">
            {filtered.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground">{loading ? "加载中…" : "暂无模型配置,点击右上角新增"}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="border-y border-slate-100 text-left text-[11px] uppercase tracking-wide text-slate-400">
                      <th className="px-5 py-2 font-medium">模型</th>
                      <th className="px-3 py-2 font-medium">能力</th>
                      <th className="px-3 py-2 font-medium">Base URL</th>
                      <th className="px-3 py-2 font-medium">Temp / Max</th>
                      <th className="px-3 py-2 font-medium">默认</th>
                      <th className="px-3 py-2 font-medium">启用</th>
                      <th className="px-3 py-2 font-medium">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.map((row) => {
                      const editing = editingId === row.id
                      const form = editForms[row.id]
                      return (
                        <Fragment key={row.id}>
                          <tr className="transition-colors hover:bg-slate-50/70">
                            <td className="px-5 py-2.5">
                              <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-semibold", PROVIDER_STYLE[row.provider] ?? "bg-slate-100  text-slate-600")}>
                                {row.provider}
                              </span>
                              <span className="ml-2 font-medium text-slate-900">{row.modelName}</span>
                            </td>
                            <td className="px-3 py-2.5 text-slate-500">{row.capability === "embed" ? "向量" : "对话"}</td>
                            <td className="max-w-[220px] truncate px-3 py-2.5 font-mono text-slate-500" title={row.baseUrl ?? ""}>{row.baseUrl ?? "—"}</td>
                            <td className="px-3 py-2.5 font-mono text-slate-500">{row.temperature ?? "—"} / {row.maxTokens ?? "—"}</td>
                            <td className="px-3 py-2.5">
                              {row.isDefault ? (
                                <span className="rounded-md bg-[#7E67F6]/10 px-1.5 py-0.5 text-[11px] font-medium text-[#7E67F6]">默认</span>
                              ) : (
                                <button className="text-xs text-slate-500 transition-colors hover:text-[#7E67F6]" onClick={() => setDefault(row.id)}>
                                  设为默认
                                </button>
                              )}
                            </td>
                            <td className="px-3 py-2.5">
                              <button
                                className={cn("relative h-5 w-9 rounded-full transition-colors", row.isActive ? "bg-[#7E67F6]" : "bg-slate-200")}
                                onClick={() => toggleActive(row)}
                                title={row.isActive ? "点击停用" : "点击启用"}
                              >
                                <span className={cn("absolute top-0.5 size-4 rounded-full bg-white shadow transition-all", row.isActive ? "left-4" : 
  "left-0.5")} />
                              </button>
                            </td>
                            <td className="px-3 py-2.5">
                              <div className="flex gap-1">
                                <Button size="icon-sm" variant="ghost" onClick={() => startEdit(row)} title="编辑">
                                  <Pencil className="size-3.5" />
                                </Button>
                                <Button size="icon-sm" variant="ghost" className="text-red-500 hover:text-red-600" onClick={() => deleteConfig(row.id)}
  title="删除">
                                  <Trash2 className="size-3.5" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                          {editing && form && (
                            <tr>
                              <td colSpan={7} className="bg-slate-50/60 px-5 py-4">
                                <ConfigForm form={form} onChange={(f) => setEditForms((prev) => ({ ...prev, [row.id]: f }))} />
                                <div className="mt-3 flex gap-2">
                                  <Button size="sm" onClick={() => saveConfig(row.id)} disabled={saving}>
                                    {saving ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : <Check className="mr-1 size-3.5" />}
                                    保存
                                  </Button>
                                  <Button size="sm" variant="outline" onClick={() => setEditingId(null)}>
                                    <X className="mr-1 size-3.5" /> 取消
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    )
  }