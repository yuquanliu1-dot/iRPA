import { Agent } from '@mariozechner/pi-agent-core'
import type { AgentEvent, AgentMessage } from '@mariozechner/pi-agent-core'
import { complete, streamSimple } from '@mariozechner/pi-ai'
import type { Message, TextContent } from '@mariozechner/pi-ai'
import type { AgentUiEvent, ChatItem, SessionSummary, SessionView } from '../shared/types'
import type { BrowserPane } from './browser'
import { COMPACT_MARKER, ENGINE_COMMANDS } from './commands'
import { getActiveChannel } from './configStore'
import { compactForStorage, pruneContext, transcriptDigest } from './context'
import { buildModel } from './llm'
import { backoffMs, classifyFailure, describeFailure, guardStream, isRecoverable, STREAM_IDLE_MS } from './recovery'
import {
  createSession,
  deleteSession as removeSession,
  getActiveSession,
  getSession,
  listSessions,
  saveMessages,
  setActiveSession
} from './sessionStore'
import { createBrowserTools, TOOL_LABELS } from './tools'

const SYSTEM_PROMPT = `你是一个桌面 RPA 助手，负责操控应用右侧内嵌的 Chromium 浏览器帮用户完成任务。

工作方式：
- 浏览器当前状态对你不可见，操作前先调用 browser_snapshot 获取页面结构（可交互元素 ref、文本、截图）。
- 点击/输入优先使用 snapshot 返回的 ref（如 e48）。ref 是唯一编号，一个 ref 只对应一个元素；也可用 role+name 语义寻址（如 role=button, name=登录）。页面跳转或内容变化后 ref 会失效，需重新 snapshot。
- 文字寻址只在唯一时可靠。页面上有多个同名元素时（如课程目录里一串"作业"），文字定位不了，要从 snapshot 里按 ref 选，并用同行的"前面:" 上下文判断是哪一个。
- 工具报"匹配到 N 个元素"时，说明文字不唯一：改用 ref，或加 nth（第几个匹配，从 1 开始），不要用同样的文字反复重试。
- 需要按住并拖动时（滑块、拖拽排序、画布操作）用 browser_drag：起止点可以是元素，也可以是截图上的像素坐标（imageX/imageY）。滑块和画布不在可访问性树里，只能靠坐标：先 browser_screenshot 看图，取把手位置作起点、目标位置作终点。
- 优先使用工具完成操作，不要臆造页面内容；不确定时先 snapshot 或 browser_screenshot 确认。
- 操作后验证结果（例如 snapshot 或 browser_read_text），失败了分析原因再调整。
- 对于不可逆或高风险操作（支付、删除数据、提交真实订单、修改账号设置等），必须先向用户说明并等待用户明确确认。
- 收藏网址用专门的工具：用户说"收藏/加书签/存一下这个页面"用 browser_bookmark_add；问"有哪些收藏"用 browser_bookmark_list；说"取消收藏/删掉收藏"用 browser_bookmark_remove；说"把收藏改成…/改个名字/换个网址"用 browser_bookmark_edit（newTitle/newUrl）。收藏夹是扁平的，没有文件夹。

回答要求：
- 用用户使用的语言回复（默认中文），简洁说明你正在做什么以及最终结果。
- 任务完成后给出简短总结；无法完成时说明卡在哪一步、需要用户提供什么。`

/** How often a failed request is retried before the run is given up on. */
const MAX_RECOVERIES = 3

/**
 * How long one request may take before it counts as hung. The SDK default is
 * ten minutes, which is a long time to stare at a frozen chat - and the SDK
 * would then retry the same request twice on its own.
 */
const REQUEST_TIMEOUT_MS = 300_000

function summarizeToolResult(result: unknown): string {
  const content = (result as { content?: { type: string; text?: string }[] } | undefined)?.content ?? []
  const text = content
    .filter((block) => block.type === 'text' && block.text)
    .map((block) => block.text)
    .join('\n')
  const hasImage = content.some((block) => block.type === 'image')
  const compact = text.replace(/\s+/g, ' ').trim().slice(0, 200)
  if (compact) return compact
  return hasImage ? '已返回截图' : '完成'
}

/**
 * Ask the model for a summary of the transcript. This is what /compact replaces
 * the context with, so the summary has to keep the goal, the steps that were
 * done and the state the page is in.
 */
async function summarizeTranscript(source: string): Promise<string> {
  const channel = getActiveChannel()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 60_000)
  try {
    const result = await complete(
      buildModel(channel),
      {
        messages: [
          {
            role: 'user',
            content:
              '把下面的对话记录压缩成一段摘要，保留：用户的目标、已经完成的关键步骤、当前页面处于什么状态、接下来还需要做什么。' +
              '直接给摘要正文，不要解释。\n\n' +
              source,
            timestamp: Date.now()
          }
        ]
      },
      { apiKey: channel.apiKey, signal: controller.signal, maxTokens: 2000 } as any
    )
    const text = result.content
      .filter((block): block is TextContent => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim()
    if (!text) throw new Error('摘要为空')
    return text
  } finally {
    clearTimeout(timer)
  }
}

/** Rebuild the transcript of a stored session for the message list. */
function toChatItems(messages: AgentMessage[]): ChatItem[] {
  const items: ChatItem[] = []
  let index = 0
  for (const message of messages) {
    if (message.role === 'user') {
      const text =
        typeof message.content === 'string'
          ? message.content
          : message.content
              .filter((block): block is TextContent => block.type === 'text')
              .map((block) => block.text)
              .join('\n')
      if (text.startsWith(COMPACT_MARKER)) {
        items.push({
          kind: 'command',
          id: `m${index++}`,
          title: '上下文压缩摘要',
          text: text.slice(COMPACT_MARKER.length).trim()
        })
      } else if (text.trim()) items.push({ kind: 'user', id: `m${index++}`, text })
    } else if (message.role === 'assistant') {
      const text = message.content
        .filter((block): block is TextContent => block.type === 'text')
        .map((block) => block.text)
        .join('')
      if (message.errorMessage) {
        items.push({
          kind: 'assistant',
          id: `m${index++}`,
          text: message.errorMessage,
          streaming: false,
          error: true
        })
      } else if (text.trim()) {
        items.push({ kind: 'assistant', id: `m${index++}`, text, streaming: false })
      }
      for (const block of message.content) {
        if (block.type !== 'toolCall') continue
        items.push({
          kind: 'tool',
          id: block.id,
          name: block.name,
          label: TOOL_LABELS[block.name] ?? block.name,
          args: block.arguments,
          status: 'running'
        })
      }
    } else if (message.role === 'toolResult') {
      const item = items.find((entry) => entry.kind === 'tool' && entry.id === message.toolCallId)
      if (item && item.kind === 'tool') {
        item.status = message.isError ? 'error' : 'done'
        item.summary = summarizeToolResult({ content: message.content })
      }
    }
  }
  return items
}

/**
 * Tokens left for the transcript once the model's output budget is reserved.
 * The context window is the total budget (input + output); maxTokens is only
 * the cap on a single reply and is clamped to what the request layer accepts.
 */
function contextBudget(): number {
  const model = buildModel(getActiveChannel())
  const contextWindow = model.contextWindow || 200_000
  const maxOutput = Math.min(model.maxTokens || 8192, 32_000)
  return Math.max(8_000, Math.floor((contextWindow - maxOutput - 2000) * 0.5))
}

export interface AgentRuntime {
  prompt(text: string): Promise<void>
  abort(): void
  listSessions(): SessionSummary[]
  current(): SessionView
  newSession(): SessionView
  switchSession(id: string): SessionView
  deleteSession(id: string): SessionView
  command(name: string): Promise<{ message: string }>
}

export function setupAgent(
  browser: BrowserPane,
  emit: (event: AgentUiEvent) => void
): AgentRuntime {
  let agent: Agent | null = null
  let aborted = false
  // Shrinks the context budget after a "too long" failure, so the retry fits.
  let contextScale = 1
  // The transcript of the active session, kept here until an agent exists.
  let pendingMessages: AgentMessage[] | null = getActiveSession().messages

  function handleEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'agent_start':
        aborted = false
        emit({ type: 'run_start' })
        break
      case 'message_update': {
        if (event.assistantMessageEvent.type === 'text_delta') {
          emit({ type: 'assistant_delta', delta: event.assistantMessageEvent.delta })
        }
        break
      }
      case 'message_end':
        if (event.message.role === 'assistant') emit({ type: 'assistant_end' })
        break
      case 'tool_execution_start':
        emit({
          type: 'tool_start',
          id: event.toolCallId,
          name: event.toolName,
          label: TOOL_LABELS[event.toolName] ?? event.toolName,
          args: event.args
        })
        break
      case 'tool_execution_end':
        emit({
          type: 'tool_end',
          id: event.toolCallId,
          name: event.toolName,
          label: TOOL_LABELS[event.toolName] ?? event.toolName,
          isError: event.isError,
          summary: summarizeToolResult(event.result)
        })
        break
      case 'agent_end':
        // The outcome is decided by the run loop below: a failed request may
        // be retried on the same transcript, so run_end is emitted there.
        persistCurrent()
        break
      default:
        break
    }
  }

  function ensureAgent(): Agent {
    const channel = getActiveChannel()
    if (!agent) {
      agent = new Agent({
        initialState: {
          systemPrompt: SYSTEM_PROMPT,
          model: buildModel(channel),
          tools: createBrowserTools(browser),
          messages: pendingMessages ?? []
        },
        convertToLlm: (messages: AgentMessage[]) =>
          messages.filter(
            (message) => message.role === 'user' || message.role === 'assistant' || message.role === 'toolResult'
          ) as Message[],
        getApiKey: () => getActiveChannel().apiKey,
        toolExecution: 'sequential',
        // Own the request deadline: the SDK would wait ten minutes and then
        // retry the same request twice on its own, without telling anyone.
        streamFn: (model, context, options) => {
          const controller = new AbortController()
          const onAbort = (): void => controller.abort()
          options?.signal?.addEventListener('abort', onAbort, { once: true })
          const inner = streamSimple(model, context, {
            ...options,
            signal: controller.signal,
            timeoutMs: REQUEST_TIMEOUT_MS,
            maxRetries: 0
          })
          return guardStream(inner, controller, STREAM_IDLE_MS)
        },
        transformContext: async (messages) => {
          try {
            return pruneContext(messages, Math.floor(contextBudget() * contextScale))
          } catch {
            return messages
          }
        }
      })
      pendingMessages = null
      agent.subscribe((event) => handleEvent(event))
    } else {
      agent.state.model = buildModel(channel)
    }
    return agent
  }

  function loadMessages(messages: AgentMessage[]): void {
    if (agent) agent.state.messages = messages
    else pendingMessages = messages
  }

  /**
   * Write the transcript of the active session back to disk. Screenshots are
   * dropped and long tool output is shortened, but every step is kept so the
   * chat history stays complete.
   */
  function persistCurrent(): void {
    if (!agent) return
    saveMessages(getActiveSession().id, compactForStorage(agent.state.messages))
  }

  /** Stop a running turn, so the run loop does not start a recovery. */
  function stopRun(): void {
    aborted = true
    agent?.abort()
  }

  /**
   * Remove the assistant turn that failed. Its text is incomplete and its tool
   * calls never ran, so keeping it would make the next request invalid.
   */
  function dropFailedTurn(active: Agent): boolean {
    const messages = active.state.messages
    const last = messages[messages.length - 1]
    if (!last || last.role !== 'assistant' || !last.errorMessage) return false
    messages.pop()
    // The retry continues from the last user message or tool result.
    const tail = messages[messages.length - 1]
    return tail !== undefined && (tail.role === 'user' || tail.role === 'toolResult')
  }

  /** The active session, as the chat list should show it. */
  function current(): SessionView {
    const session = getActiveSession()
    return { id: session.id, title: session.title, items: toChatItems(session.messages) }
  }

  function newSession(): SessionView {
    stopRun()
    persistCurrent()
    const session = createSession()
    loadMessages([])
    return { id: session.id, title: session.title, items: [] }
  }

  function switchSession(id: string): SessionView {
    stopRun()
    persistCurrent()
    const session = getSession(id)
    if (!session) throw new Error('会话不存在')
    setActiveSession(id)
    loadMessages(session.messages)
    return { id: session.id, title: session.title, items: toChatItems(session.messages) }
  }

  function deleteSession(id: string): SessionView {
    stopRun()
    persistCurrent()
    removeSession(id)
    const session = getActiveSession()
    loadMessages(session.messages)
    return { id: session.id, title: session.title, items: toChatItems(session.messages) }
  }

  /**
   * Run one user request and keep it alive. A failed request is retried on
   * the same transcript - the failed turn is dropped and the agent continues -
   * so a slow or dropped connection does not end the conversation.
   */
  async function runWithRecovery(text: string): Promise<void> {
    const active = ensureAgent()
    for (let attempt = 0; ; attempt++) {
      try {
        if (attempt === 0) await active.prompt(text)
        else await active.continue()
      } catch (error) {
        emit({
          type: 'run_end',
          error: error instanceof Error ? error.message : String(error)
        })
        return
      }
      const failure = aborted ? undefined : active.state.errorMessage
      if (!failure) {
        contextScale = 1
        persistCurrent()
        emit({ type: 'run_end' })
        return
      }
      const kind = classifyFailure(failure)
      if (!isRecoverable(kind) || attempt >= MAX_RECOVERIES) {
        // The failed turn is broken as well when recovery is not possible.
        dropFailedTurn(active)
        persistCurrent()
        emit({ type: 'run_end', error: failure })
        return
      }
      // Recover: drop the failed turn, shrink the context when it did not fit,
      // and continue the same conversation.
      if (!dropFailedTurn(active)) {
        persistCurrent()
        emit({ type: 'run_end', error: failure })
        return
      }
      if (kind === 'context') contextScale = Math.max(0.35, contextScale * 0.5)
      persistCurrent()
      emit({
        type: 'retry',
        text: `${describeFailure(kind)}，正在自动恢复（第 ${attempt + 1}/${MAX_RECOVERIES} 次）…`
      })
      await new Promise((resolve) => setTimeout(resolve, backoffMs(attempt + 1)))
      if (aborted) {
        emit({ type: 'run_end' })
        return
      }
    }
  }

  /**
   * Run one of the engine commands. The model never sees them: the engine does
   * the work itself and reports what it did.
   */
  async function command(name: string): Promise<{ message: string }> {
    switch (name) {
      case '/help':
        return {
          message: ENGINE_COMMANDS.map((item) => `${item.name}  ${item.description}`).join('\n')
        }
      case '/clear':
        stopRun()
        contextScale = 1
        loadMessages([])
        saveMessages(getActiveSession().id, [])
        return { message: '上下文已清空，可以重新开始了。' }
      case '/compact': {
        stopRun()
        const source = transcriptDigest(agent?.state.messages ?? getActiveSession().messages)
        if (!source.trim()) return { message: '当前对话还是空的，无需压缩。' }
        const summary = await summarizeTranscript(source)
        const messages: AgentMessage[] = [
          { role: 'user', content: `${COMPACT_MARKER}\n${summary}`, timestamp: Date.now() }
        ]
        contextScale = 1
        loadMessages(messages)
        saveMessages(getActiveSession().id, messages)
        return { message: `上下文已压缩为摘要（${summary.length} 字）。` }
      }
      default:
        throw new Error(`未知命令：${name}`)
    }
  }

  return {
    async prompt(text: string): Promise<void> {
      aborted = false
      await runWithRecovery(text)
    },
    abort(): void {
      stopRun()
    },
    listSessions,
    current,
    newSession,
    switchSession,
    deleteSession,
    command
  }
}
