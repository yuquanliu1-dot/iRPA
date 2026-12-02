import { Agent } from '@mariozechner/pi-agent-core'
import type { AgentEvent, AgentMessage } from '@mariozechner/pi-agent-core'
import type { Message, TextContent } from '@mariozechner/pi-ai'
import type { AgentUiEvent, ChatItem, SessionSummary, SessionView } from '../shared/types'
import type { BrowserPane } from './browser'
import { getActiveChannel } from './configStore'
import { compactForStorage, pruneContext } from './context'
import { buildModel } from './llm'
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

回答要求：
- 用用户使用的语言回复（默认中文），简洁说明你正在做什么以及最终结果。
- 任务完成后给出简短总结；无法完成时说明卡在哪一步、需要用户提供什么。`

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
      if (text.trim()) items.push({ kind: 'user', id: `m${index++}`, text })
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
}

export function setupAgent(
  browser: BrowserPane,
  emit: (event: AgentUiEvent) => void
): AgentRuntime {
  let agent: Agent | null = null
  let aborted = false
  let runEnded = false
  // The transcript of the active session, kept here until an agent exists.
  let pendingMessages: AgentMessage[] | null = getActiveSession().messages

  function handleEvent(event: AgentEvent): void {
    switch (event.type) {
      case 'agent_start':
        aborted = false
        runEnded = false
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
      case 'agent_end': {
        runEnded = true
        persistCurrent()
        const error = aborted ? undefined : agent?.state.errorMessage
        emit({ type: 'run_end', ...(error ? { error } : {}) })
        break
      }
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
        transformContext: async (messages) => {
          try {
            return pruneContext(messages, contextBudget())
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

  /** The active session, as the chat list should show it. */
  function current(): SessionView {
    const session = getActiveSession()
    return { id: session.id, title: session.title, items: toChatItems(session.messages) }
  }

  function newSession(): SessionView {
    agent?.abort()
    persistCurrent()
    const session = createSession()
    loadMessages([])
    return { id: session.id, title: session.title, items: [] }
  }

  function switchSession(id: string): SessionView {
    agent?.abort()
    persistCurrent()
    const session = getSession(id)
    if (!session) throw new Error('会话不存在')
    setActiveSession(id)
    loadMessages(session.messages)
    return { id: session.id, title: session.title, items: toChatItems(session.messages) }
  }

  function deleteSession(id: string): SessionView {
    agent?.abort()
    persistCurrent()
    removeSession(id)
    const session = getActiveSession()
    loadMessages(session.messages)
    return { id: session.id, title: session.title, items: toChatItems(session.messages) }
  }

  return {
    async prompt(text: string): Promise<void> {
      runEnded = false
      try {
        const active = ensureAgent()
        await active.prompt(text)
      } catch (error) {
        if (!runEnded) {
          runEnded = true
          emit({
            type: 'run_end',
            error: error instanceof Error ? error.message : String(error)
          })
        }
      }
    },
    abort(): void {
      aborted = true
      agent?.abort()
    },
    listSessions,
    current,
    newSession,
    switchSession,
    deleteSession
  }
}
