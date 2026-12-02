import { useEffect, useState } from 'react'
import { Activity, Check, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import type {
  LlmChannelView,
  LlmConfigView,
  LlmProvider,
  LlmTestResult
} from '../../../shared/types'
import { LLM_PROVIDERS, PROVIDER_INFO } from '../../../shared/types'
import Button from './ui/Button'
import Dialog from './ui/Dialog'
import Input from './ui/Input'

interface ChannelDraft {
  id: string
  name: string
  provider: LlmProvider
  model: string
  baseUrl: string
  maxTokens: string
  contextWindow: string
  resolvedContextWindow: number
  apiKey: string
  apiKeyMasked: string
  hasApiKey: boolean
  isNew: boolean
}

const BASE_URL_PLACEHOLDER: Record<LlmProvider, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  google: 'https://generativelanguage.googleapis.com',
  'openai-compatible': 'https://api.deepseek.com/v1（示例）'
}

function toDraft(channel: LlmChannelView): ChannelDraft {
  return {
    id: channel.id,
    name: channel.name,
    provider: channel.provider,
    model: channel.model,
    baseUrl: channel.baseUrl ?? '',
    maxTokens: channel.maxTokens != null ? String(channel.maxTokens) : '',
    contextWindow: channel.contextWindow != null ? String(channel.contextWindow) : '',
    resolvedContextWindow: channel.resolvedContextWindow,
    apiKey: '',
    apiKeyMasked: channel.apiKeyMasked,
    hasApiKey: channel.hasApiKey,
    isNew: false
  }
}

function newDraft(): ChannelDraft {
  return {
    id: crypto.randomUUID(),
    name: '',
    provider: 'anthropic',
    model: PROVIDER_INFO.anthropic.defaultModel,
    baseUrl: '',
    maxTokens: '',
    contextWindow: '',
    resolvedContextWindow: 0,
    apiKey: '',
    apiKeyMasked: '',
    hasApiKey: false,
    isNew: true
  }
}

/** 200000 -> "200k", 1000000 -> "1M" */
function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${Math.round(value / 100_000) / 10}M`
  if (value >= 1000) return `${Math.round(value / 1000)}k`
  return String(value)
}

function positiveIntegerInvalid(value: string): boolean {
  const trimmed = value.trim()
  return trimmed !== '' && (!/^\d+$/.test(trimmed) || Number(trimmed) < 1)
}

function draftError(draft: ChannelDraft): string | null {
  if (!draft.name.trim()) return '渠道名称不能为空'
  if (!draft.model.trim()) return '模型名称不能为空'
  if (draft.isNew && !draft.apiKey.trim()) return '新增渠道必须填写 API Key'
  if (draft.provider === 'openai-compatible' && !draft.baseUrl.trim()) {
    return 'OpenAI 兼容渠道必须填写 Base URL'
  }
  if (positiveIntegerInvalid(draft.maxTokens)) return '单次输出上限必须是正整数'
  if (positiveIntegerInvalid(draft.contextWindow)) return '上下文窗口必须是正整数'
  const maxTokens = Number(draft.maxTokens.trim())
  const contextWindow = Number(draft.contextWindow.trim())
  if (
    draft.maxTokens.trim() &&
    draft.contextWindow.trim() &&
    contextWindow <= maxTokens
  ) {
    return '上下文窗口必须大于单次输出上限'
  }
  return null
}

export default function SettingsDialog({
  open,
  onClose,
  onSaved
}: {
  open: boolean
  onClose: () => void
  onSaved: (view: LlmConfigView) => void
}) {
  const [loading, setLoading] = useState(false)
  const [drafts, setDrafts] = useState<ChannelDraft[]>([])
  const [defaultId, setDefaultId] = useState('')
  const [editor, setEditor] = useState<ChannelDraft | null>(null)
  const [editorError, setEditorError] = useState('')
  const [editorTest, setEditorTest] = useState<LlmTestResult | null>(null)
  const [editorTesting, setEditorTesting] = useState(false)
  const [rowTesting, setRowTesting] = useState<string | null>(null)
  const [rowResults, setRowResults] = useState<Record<string, LlmTestResult>>({})
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!open) return
    setStatus(null)
    setEditor(null)
    setRowResults({})
    setLoading(true)
    void window.irpa.config
      .get()
      .then((view) => {
        setDrafts(view.channels.map(toDraft))
        setDefaultId(view.defaultChannelId)
      })
      .finally(() => setLoading(false))
  }, [open])

  const setEditorField = <K extends keyof ChannelDraft>(key: K, value: ChannelDraft[K]): void => {
    setEditor((current) => (current ? { ...current, [key]: value } : current))
    setEditorTest(null)
  }

  const testDraft = async (draft: ChannelDraft): Promise<LlmTestResult> => {
    return window.irpa.config.test({
      channelId: draft.isNew ? undefined : draft.id,
      provider: draft.provider,
      model: draft.model.trim(),
      ...(draft.baseUrl.trim() ? { baseUrl: draft.baseUrl.trim() } : {}),
      ...(draft.maxTokens.trim() ? { maxTokens: Number(draft.maxTokens.trim()) } : {}),
      ...(draft.contextWindow.trim() ? { contextWindow: Number(draft.contextWindow.trim()) } : {}),
      ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {})
    })
  }

  const runEditorTest = async (): Promise<void> => {
    if (!editor) return
    const error = draftError(editor)
    if (error && !(error.includes('API Key') && !editor.isNew)) {
      setEditorTest({ ok: false, error })
      return
    }
    setEditorTesting(true)
    try {
      setEditorTest(await testDraft(editor))
    } catch (err) {
      setEditorTest({ ok: false, error: err instanceof Error ? err.message : String(err) })
    } finally {
      setEditorTesting(false)
    }
  }

  const runRowTest = async (draft: ChannelDraft): Promise<void> => {
    setRowTesting(draft.id)
    try {
      const result = await testDraft(draft)
      setRowResults((prev) => ({ ...prev, [draft.id]: result }))
    } catch (err) {
      setRowResults((prev) => ({
        ...prev,
        [draft.id]: { ok: false, error: err instanceof Error ? err.message : String(err) }
      }))
    } finally {
      setRowTesting(null)
    }
  }

  const confirmEditor = (): void => {
    if (!editor) return
    const error = draftError(editor)
    if (error) {
      setEditorError(error)
      return
    }
    setDrafts((prev) => {
      const exists = prev.some((draft) => draft.id === editor.id)
      return exists ? prev.map((draft) => (draft.id === editor.id ? editor : draft)) : [...prev, editor]
    })
    setDefaultId((current) => current || editor.id)
    setEditor(null)
  }

  const removeDraft = (id: string): void => {
    setDrafts((prev) => {
      const next = prev.filter((draft) => draft.id !== id)
      setDefaultId((currentDefault) =>
        currentDefault === id ? (next[0]?.id ?? '') : currentDefault
      )
      return next
    })
  }

  const saveAll = async (): Promise<void> => {
    if (drafts.length === 0) return
    for (const draft of drafts) {
      const error = draftError(draft)
      if (error) {
        setStatus({ ok: false, text: `「${draft.name || '未命名渠道'}」：${error}` })
        return
      }
    }
    setSaving(true)
    setStatus(null)
    try {
      const view = await window.irpa.config.save({
        defaultChannelId: defaultId || drafts[0]!.id,
        channels: drafts.map((draft) => ({
          id: draft.id,
          name: draft.name.trim(),
          provider: draft.provider,
          model: draft.model.trim(),
          ...(draft.baseUrl.trim() ? { baseUrl: draft.baseUrl.trim() } : {}),
          ...(draft.maxTokens.trim() ? { maxTokens: Number(draft.maxTokens.trim()) } : {}),
          ...(draft.contextWindow.trim() ? { contextWindow: Number(draft.contextWindow.trim()) } : {}),
          ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {})
        }))
      })
      setDrafts(view.channels.map(toDraft))
      setDefaultId(view.defaultChannelId)
      setStatus({ ok: true, text: '配置已保存' })
      onSaved(view)
    } catch (err) {
      setStatus({ ok: false, text: err instanceof Error ? err.message : String(err) })
    } finally {
      setSaving(false)
    }
  }

  const providerInfo = editor ? PROVIDER_INFO[editor.provider] : null

  return (
    <>
      <Dialog
        open={open}
        onClose={onClose}
        title="设置"
        width={620}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={onClose}>
              关闭
            </Button>
            <Button disabled={drafts.length === 0 || saving} onClick={() => void saveAll()}>
              {saving ? '保存中…' : '保存配置'}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-4 p-5">
          <div>
            <h3 className="text-[14px] font-semibold">LLM 提供商</h3>
            <p className="mt-1 text-[12px] leading-5 text-[var(--muted-foreground)]">
              可配置多个模型渠道，对话使用「默认渠道」。API Key 只保存在本机（系统加密存储），界面仅显示掩码。
            </p>
          </div>

          <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--card)] p-3">
            <label className="mb-1 block text-[12px] font-medium text-[var(--muted-foreground)]">
              默认渠道
            </label>
            <select
              className="input-base"
              value={defaultId}
              disabled={drafts.length === 0}
              onChange={(event) => setDefaultId(event.target.value)}
            >
              {drafts.length === 0 && <option value="">尚未添加渠道</option>}
              {drafts.map((draft) => (
                <option key={draft.id} value={draft.id}>
                  {draft.name}
                </option>
              ))}
            </select>
          </div>

          <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--card)]">
            <div className="hairline-bottom flex items-center gap-2 px-4 py-3">
              <Activity size={14} className="text-[var(--primary)]" />
              <h3 className="flex-1 text-[14px] font-semibold">渠道列表</h3>
              <Button size="sm" onClick={() => { setEditor(newDraft()); setEditorError(''); setEditorTest(null) }}>
                <Plus size={12} />
                新增渠道
              </Button>
            </div>
            <div className="p-2">
              {loading ? (
                <div className="flex items-center gap-2 px-2 py-4 text-[12px] text-[var(--muted-foreground)]">
                  <Loader2 size={14} className="animate-spin" />
                  加载中…
                </div>
              ) : drafts.length === 0 ? (
                <div className="px-2 py-6 text-center text-[12px] text-[var(--muted-foreground)]">
                  还没有渠道，点击「新增渠道」开始配置
                </div>
              ) : (
                drafts.map((draft) => {
                  const result = rowResults[draft.id]
                  return (
                    <div key={draft.id} className="flex items-center gap-2 px-2 py-2">
                      <span className="min-w-0 truncate text-[12px] font-medium">{draft.name}</span>
                      {draft.id === defaultId && (
                        <span
                          className="shrink-0 rounded px-1.5 py-[1px] text-[10px]"
                          style={{ background: 'var(--primary-soft)', color: 'var(--primary)' }}
                        >
                          默认
                        </span>
                      )}
                      {result && (
                        <span className="shrink-0" title={result.ok ? `连接正常 ${result.latencyMs}ms` : result.error}>
                          {result.ok ? (
                            <Check size={12} className="text-[var(--success)]" />
                          ) : (
                            <X size={12} className="text-[var(--destructive)]" />
                          )}
                        </span>
                      )}
                      {draft.resolvedContextWindow > 0 && (
                        <span
                          className="shrink-0 text-[11px] text-[var(--muted-foreground)]"
                          title={`上下文窗口 ${draft.resolvedContextWindow} tokens`}
                        >
                          窗口 {formatTokens(draft.resolvedContextWindow)}
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate text-right text-[11px] text-[var(--muted-foreground)]">
                        {PROVIDER_INFO[draft.provider].label} · {draft.model}
                      </span>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="测试连接"
                        disabled={rowTesting === draft.id}
                        onClick={() => void runRowTest(draft)}
                      >
                        {rowTesting === draft.id ? (
                          <Loader2 size={13} className="animate-spin" />
                        ) : (
                          <Activity size={13} />
                        )}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="编辑"
                        onClick={() => {
                          setEditor({ ...draft })
                          setEditorError('')
                          setEditorTest(null)
                        }}
                      >
                        <Pencil size={13} />
                      </Button>
                      <Button variant="ghost" size="icon" title="删除" onClick={() => removeDraft(draft.id)}>
                        <Trash2 size={13} className="text-[var(--destructive)]" />
                      </Button>
                    </div>
                  )
                })
              )}
            </div>
          </div>

          {status && (
            <div
              className="text-[12px]"
              style={{ color: status.ok ? 'var(--success)' : 'var(--destructive)' }}
            >
              {status.text}
            </div>
          )}
        </div>
      </Dialog>

      <Dialog
        open={!!editor}
        onClose={() => setEditor(null)}
        title={editor?.isNew ? '新增渠道' : '编辑渠道'}
        width={520}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditor(null)}>
              取消
            </Button>
            <Button onClick={confirmEditor}>确定</Button>
          </div>
        }
      >
        {editor && (
          <div className="flex flex-col gap-3 px-5 py-4">
            <Input
              label="名称"
              placeholder="例如：Claude 主力"
              value={editor.name}
              onChange={(event) => setEditorField('name', event.target.value)}
            />
            <div className="flex flex-col gap-1">
              <label className="text-[12px] font-medium text-[var(--muted-foreground)]">提供商</label>
              <select
                className="input-base"
                value={editor.provider}
                onChange={(event) => {
                  const provider = event.target.value as LlmProvider
                  setEditor((current) => {
                    if (!current) return current
                    return {
                      ...current,
                      provider,
                      model: current.model.trim() ? current.model : PROVIDER_INFO[provider].defaultModel
                    }
                  })
                  setEditorTest(null)
                }}
              >
                {LLM_PROVIDERS.map((provider) => (
                  <option key={provider} value={provider}>
                    {PROVIDER_INFO[provider].label}
                  </option>
                ))}
              </select>
            </div>
            <Input
              type="password"
              label="API Key"
              placeholder="sk-..."
              value={editor.apiKey}
              onChange={(event) => setEditorField('apiKey', event.target.value)}
              hint={
                editor.hasApiKey
                  ? `已保存：${editor.apiKeyMasked} · 留空保持不变`
                  : 'API Key 只保存在本机'
              }
            />
            <Input
              label="Base URL"
              placeholder={BASE_URL_PLACEHOLDER[editor.provider]}
              value={editor.baseUrl}
              onChange={(event) => setEditorField('baseUrl', event.target.value)}
              hint={
                providerInfo?.needsBaseUrl
                  ? 'OpenAI 兼容端点必填，例如 DeepSeek / OpenRouter / Ollama / vLLM'
                  : '留空使用官方端点；使用中转/网关时填写完整 Base URL'
              }
            />
            <Input
              label="模型"
              placeholder="例如 claude-sonnet-4-6"
              value={editor.model}
              onChange={(event) => setEditorField('model', event.target.value)}
              hint={
                PROVIDER_INFO[editor.provider].defaultModel
                  ? `默认：${PROVIDER_INFO[editor.provider].defaultModel}`
                  : '填写服务端提供的模型名，例如 deepseek-chat'
              }
            />
            <Input
              type="number"
              min={1}
              label="单次输出上限（max_tokens）"
              placeholder="留空默认 8192"
              value={editor.maxTokens}
              onChange={(event) => setEditorField('maxTokens', event.target.value)}
              hint={
                Number(editor.maxTokens) > 32000
                  ? '超过 32000 不会生效（发送层会夹到 32000）——你可能想填的是上下文窗口。'
                  : '模型一次回复最多生成多少 token，作为请求里的 max_tokens 发给服务端。'
              }
            />
            <Input
              type="number"
              min={1}
              label="上下文窗口（context window）"
              placeholder="留空默认 200000"
              value={editor.contextWindow}
              onChange={(event) => setEditorField('contextWindow', event.target.value)}
              hint="一次请求能容纳的总 token（输入 + 输出），不会发给服务端。超出时应用会自动裁剪旧截图。"
            />
            <div className="flex items-center gap-3">
              <Button variant="ghost" size="sm" disabled={editorTesting} onClick={() => void runEditorTest()}>
                {editorTesting ? '测试中…' : '测试连接'}
              </Button>
              {editorTest?.ok && (
                <span className="text-[12px]" style={{ color: 'var(--success)' }}>
                  连接正常 · {editorTest.latencyMs}ms
                </span>
              )}
              {editorTest && !editorTest.ok && (
                <span className="min-w-0 truncate text-[12px]" style={{ color: 'var(--destructive)' }} title={editorTest.error}>
                  {editorTest.error}
                </span>
              )}
            </div>
            {editorError && (
              <div className="text-[12px]" style={{ color: 'var(--destructive)' }}>
                {editorError}
              </div>
            )}
          </div>
        )}
      </Dialog>
    </>
  )
}
