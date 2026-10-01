import { Fragment, useEffect, useMemo, useState } from "react"
  import { Button } from "@/components/ui/button"
  import { Input } from "@/components/ui/input"
  import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
  import { Ban, Check, KeyRound, Loader2, Pencil, Plus, RefreshCw, Trash2, TriangleAlert, X } from "lucide-react"
  import { cn } from "@/lib/utils"
  import { api } from "@/lib/api"

  interface ModelConfig {
    id: number
    provider: string
    modelName: string
    baseUrl: string | null
    capability: string
    temperature: number | null
    maxTokens: number | null
    isDefault: boolean
    isActive: boolean
    createdAt: string
    /** 密钥是否已保存。密钥本身永不回传,前端只能知道「有没有」 */
    apiKeySet: boolean
    /** encrypted = 已加密;legacy-plaintext = 历史明文(重启时迁移);empty = 未配置 */
    apiKeyStorage: "encrypted" | "legacy-plaintext" | "empty"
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

  /** 该行密钥的存储形态标签:明文存储需要在界面上明确告警,不能只在文档里说明 */
  const KEY_STORAGE_META: Record<ModelConfig["apiKeyStorage"], { label: string; className: string }> = {
    encrypted: { label: "已配置(加密)", className: "bg-emerald-50 text-emerald-700" },
    "legacy-plaintext": { label: "明文存储,重启后自动迁移", className: "bg-amber-100 text-amber-700" },
    empty: { label: "未配置", className: "text-slate-400" },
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
      // 接口不再回传密钥,所以编辑表单永远从空开始:
      // 空 = 不改动(PATCH 里不带 api_key),要清除得显式点「清除密钥」。
      api_key: "",
      capability: r.capability,
      temperature: r.temperature != null ? String(r.temperature) : "0.7",
      max_tokens: r.maxTokens != null ? String(r.maxTokens) : "2048",
      is_default: r.isDefault,
      is_active: r.isActive,
    }
  }

  function ConfigForm({
    form,
    onChange,
    keyStatus,
    onClearKey,
    clearDisabled,
  }: {
    form: FormState
    onChange: (f: FormState) => void
    /** 编辑已有配置时传入该行的密钥状态;新增表单没有历史密钥,故不传 */
    keyStatus?: { apiKeySet: boolean; apiKeyStorage: ModelConfig["apiKeyStorage"] }
    /** 清除已保存的密钥(PATCH api_key: ""),不传则隐藏该按钮 */
    onClearKey?: () => void
    clearDisabled?: boolean
  }) {
    const set = (patch: Partial<FormState>) => onChange({ ...form, ...patch })
    const keySet = keyStatus?.apiKeySet ?? false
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
        <div className="text-sm">
          <span className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
            <KeyRound className="size-3" />
            API Key(外部模型需要)
            <span
              className={cn(
                "rounded px-1.5 py-0.5 text-[11px] font-medium",
                keySet ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500",
              )}
            >
              {keySet ? "已配置(留空表示不修改)" : "未配置"}
            </span>
          </span>
          <div className="mt-1 flex gap-2">
            <Input
              placeholder={keySet ? "留空 = 保持现有密钥" : "sk-..."}
              value={form.api_key}
              onChange={(e) => set({ api_key: e.target.value })}
            />
            {onClearKey && (
              <Button
                size="sm"
                variant="outline"
                className="shrink-0 text-red-500 hover:text-red-600"
                onClick={onClearKey}
                disabled={!keySet || !!clearDisabled}
                title={keySet ? '清除已保存的密钥(提交 api_key: "")' : "当前没有已保存的密钥可清除"}
              >
                <Ban className="mr-1 size-3.5" /> 清除密钥
              </Button>
            )}
          </div>
        </div>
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
    /** 保存/清除密钥后的一句话结果(密钥不回传,只能靠动作本身说明结果) */
    const [notice, setNotice] = useState<string | null>(null)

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
      setNotice(null)
    }

    async function createConfig() {
      setSaving(true)
      setError(null)
      setNotice(null)
      try {
        await api("/api/model-configs", {
          method: "POST",
          body: JSON.stringify({
            provider: addForm.provider,
            model_name: addForm.model_name,
            base_url: addForm.base_url,
            api_key: addForm.api_key.trim(),
            capability: addForm.capability,
            temperature: addForm.temperature ? Number(addForm.temperature) : undefined,
            max_tokens: addForm.max_tokens ? Number(addForm.max_tokens) : undefined,
            is_default: addForm.is_default,
            is_active: addForm.is_active,
          }),
        })
        setShowAdd(false)
        setAddForm(EMPTY_FORM)
        setNotice(addForm.api_key.trim() ? "已新增配置(含密钥)" : "已新增配置(未设置密钥)")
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
      setNotice(null)
      // PATCH 的 api_key 是三态语义:不带 = 保持原值,空串 = 清除,有值 = 覆盖。
      // 密钥拿不到原文,所以「表单里的 api_key 为空」必须翻译成「不带这个字段」,
      // 否则每次保存都会把已经配置好的密钥清掉。
      const key = form.api_key.trim()
      try {
        await api(`/api/model-configs/${id}`, {
          method: "PATCH",
          body: JSON.stringify({
            provider: form.provider,
            model_name: form.model_name,
            base_url: form.base_url,
            capability: form.capability,
            temperature: form.temperature ? Number(form.temperature) : undefined,
            max_tokens: form.max_tokens ? Number(form.max_tokens) : undefined,
            is_default: form.is_default,
            is_active: form.is_active,
            ...(key ? { api_key: key } : {}),
          }),
        })
        setNotice(key ? "已保存,密钥已替换" : "已保存,密钥保持原值不变")
        setEditingId(null)
        await load()
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e))
      } finally {
        setSaving(false)
      }
    }

    /** 显式清除密钥:三态语义里的「空串」,与「不改动」严格区分 */
    async function clearKey(id: number) {
      if (!window.confirm("确认清除该配置已保存的密钥？清除后调用该 Provider 会失败,直到重新填写。")) return
      setSaving(true)
      setError(null)
      setNotice(null)
      try {
        await api(`/api/model-configs/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ api_key: "" }),
        })
        // 表单里残留在输入框里的替换值也要一起丢掉,否则一保存又把密钥写回去了
        setEditForms((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], api_key: "" } } : prev))
        setNotice("密钥已清除")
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
        {notice && <p className="text-sm text-emerald-600">{notice}</p>}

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
                      <th className="px-3 py-2 font-medium">密钥</th>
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
                      const keyMeta = KEY_STORAGE_META[row.apiKeyStorage] ?? KEY_STORAGE_META.empty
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
                            <td className="px-3 py-2.5">
                              {/* 密钥不回传,这里只说状态;明文存量必须显式告警,否则用户不会知道去重启 */}
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium",
                                  keyMeta.className,
                                )}
                                title={
                                  row.apiKeyStorage === "legacy-plaintext"
                                    ? "该凭证仍是加密收紧之前写入的明文,服务下次启动时会自动加密迁移"
                                    : row.apiKeySet
                                      ? "已保存加密凭证,密钥原文不会回传给前端"
                                      : "未保存密钥(本地 Ollama 通常不需要)"
                                }
                              >
                                {row.apiKeyStorage === "legacy-plaintext" && <TriangleAlert className="size-3" />}
                                {keyMeta.label}
                              </span>
                            </td>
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
                              <td colSpan={8} className="bg-slate-50/60 px-5 py-4">
                                <ConfigForm
                                  form={form}
                                  onChange={(f) => setEditForms((prev) => ({ ...prev, [row.id]: f }))}
                                  keyStatus={{ apiKeySet: row.apiKeySet, apiKeyStorage: row.apiKeyStorage }}
                                  onClearKey={() => void clearKey(row.id)}
                                  clearDisabled={saving}
                                />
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