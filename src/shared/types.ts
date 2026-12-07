export type LlmProvider = 'anthropic' | 'openai' | 'google' | 'openai-compatible'

export const PROVIDER_INFO: Record<LlmProvider, { label: string; defaultModel: string; needsBaseUrl: boolean }> = {
  anthropic: { label: 'Anthropic', defaultModel: 'claude-sonnet-4-6', needsBaseUrl: false },
  openai: { label: 'OpenAI', defaultModel: 'gpt-4o-mini', needsBaseUrl: false },
  google: { label: 'Google Gemini', defaultModel: 'gemini-2.0-flash', needsBaseUrl: false },
  'openai-compatible': { label: 'OpenAI 兼容', defaultModel: '', needsBaseUrl: true }
}

export const LLM_PROVIDERS = Object.keys(PROVIDER_INFO) as LlmProvider[]

/** Write input for one channel. Empty apiKey means "keep the stored key" (merged by id). */
export interface LlmChannelInput {
  id: string
  name: string
  provider: LlmProvider
  model: string
  baseUrl?: string
  /** Max tokens the model may generate in one reply. Sent as max_tokens. */
  maxTokens?: number
  /** Total tokens (input + output) one request may occupy. Never sent to the API. */
  contextWindow?: number
  apiKey?: string
}

/** Read view of one channel: the API key is never sent to the renderer in plaintext. */
export interface LlmChannelView {
  id: string
  name: string
  provider: LlmProvider
  model: string
  baseUrl?: string
  maxTokens?: number
  contextWindow?: number
  /** The context window the app actually uses, after the model catalog and the channel's own value. */
  resolvedContextWindow: number
  apiKeyMasked: string
  hasApiKey: boolean
}

export interface LlmConfigView {
  channels: LlmChannelView[]
  defaultChannelId: string
}

export interface LlmConfigInput {
  channels: LlmChannelInput[]
  defaultChannelId: string
}

export interface LlmTestInput {
  channelId?: string
  provider: LlmProvider
  apiKey?: string
  model: string
  baseUrl?: string
  maxTokens?: number
  contextWindow?: number
}

export interface LlmTestResult {
  ok: boolean
  latencyMs?: number
  error?: string
}

export interface BrowserState {
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  muted: boolean
  /** Whether pointer and keyboard actions are drawn over the page. */
  overlay: boolean
}

/** One saved address. */
export interface Bookmark {
  id: string
  title: string
  url: string
  createdAt: number
}

/** Schemes a bookmark may point at. about:/data:/javascript: are excluded. */
const BOOKMARKABLE_SCHEMES = new Set(['http:', 'https:', 'file:'])

export function isBookmarkableUrl(url: string): boolean {
  const trimmed = url.trim()
  if (!trimmed || trimmed === 'about:blank') return false
  try {
    return BOOKMARKABLE_SCHEMES.has(new URL(trimmed).protocol)
  } catch {
    return false
  }
}

/**
 * The identity of a bookmark URL: scheme and host lowercased, the default port
 * dropped and the root path removed. Path and query stay verbatim, so /a and
 * /a/ remain different addresses.
 */
export function canonicalUrl(url: string): string {
  try {
    const parsed = new URL(url.trim())
    const scheme = parsed.protocol.toLowerCase()
    const host = parsed.host.toLowerCase()
    const defaultPort = (scheme === 'http:' && parsed.port === '80') || (scheme === 'https:' && parsed.port === '443')
    const port = defaultPort ? '' : parsed.port
    const path = parsed.pathname === '/' ? '' : parsed.pathname
    return `${scheme}//${host}${port ? `:${port}` : ''}${path}${parsed.search}${parsed.hash}`
  } catch {
    return url.trim()
  }
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** A command the engine handles itself; everything else is sent to the model. */
export interface EngineCommand {
  name: string
  description: string
}

export type AgentUiEvent =
  | { type: 'run_start' }
  | { type: 'assistant_delta'; delta: string }
  | { type: 'assistant_end' }
  | { type: 'tool_start'; id: string; name: string; label: string; args: unknown }
  | { type: 'tool_end'; id: string; name: string; label: string; isError: boolean; summary: string }
  /** The run failed but is being retried on the same transcript. */
  | { type: 'retry'; text: string }
  | { type: 'run_end'; error?: string }

/** One entry of the chat transcript, as shown in the message list. */
export type ChatItem =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'assistant'; id: string; text: string; streaming: boolean; error?: boolean }
  | { kind: 'notice'; id: string; text: string }
  /** Output of an engine command, e.g. /help or a compacted summary. */
  | { kind: 'command'; id: string; text: string; title?: string }
  | {
      kind: 'tool'
      id: string
      name: string
      label: string
      args: unknown
      status: 'running' | 'done' | 'error'
      summary?: string
    }

/** A conversation kept in the history. */
export interface SessionSummary {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messageCount: number
}

export interface SessionListView {
  activeId: string
  sessions: SessionSummary[]
}

/** The active session plus the transcript to render for it. */
export interface SessionView {
  id: string
  title: string
  items: ChatItem[]
}

/** Typed API exposed to the renderer via contextBridge (window.irpa). */
export interface IrpaApi {
  config: {
    get(): Promise<LlmConfigView>
    save(input: LlmConfigInput): Promise<LlmConfigView>
    test(input: LlmTestInput): Promise<LlmTestResult>
  }
  agent: {
    prompt(text: string): Promise<void>
    abort(): void
    onEvent(callback: (event: AgentUiEvent) => void): () => void
    /** The commands the engine runs itself. */
    commands(): Promise<EngineCommand[]>
    /** Run one of them; the message is what the chat shows. */
    command(name: string): Promise<{ message: string }>
  }
  sessions: {
    list(): Promise<SessionListView>
    current(): Promise<SessionView>
    create(): Promise<SessionView>
    switch(id: string): Promise<SessionView>
    remove(id: string): Promise<SessionView>
  }
  browser: {
    setBounds(rect: Rect): void
    setVisible(visible: boolean): void
    navigate(url: string): Promise<BrowserState>
    back(): Promise<BrowserState>
    forward(): Promise<BrowserState>
    reload(): Promise<BrowserState>
    fitWidth(): Promise<void>
    setMuted(muted: boolean): void
    /** Draw pointer and keyboard actions over the page. */
    setOverlay(enabled: boolean): void
    getState(): Promise<BrowserState>
    onState(callback: (state: BrowserState) => void): () => void
    /** Visibility and bounds of the native view, for diagnostics. */
    getViewState(): Promise<{ visible: boolean; bounds: Rect }>
  }
  bookmarks: {
    list(): Promise<Bookmark[]>
    add(input: { url: string; title?: string }): Promise<Bookmark[]>
    remove(id: string): Promise<Bookmark[]>
    edit(id: string, input: { title?: string; url?: string }): Promise<Bookmark[]>
    onChange(callback: (bookmarks: Bookmark[]) => void): () => void
  }
}
