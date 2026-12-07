import { useEffect, useState } from 'react'
import type { AgentUiEvent, ChatItem, EngineCommand, SessionSummary } from '../../../shared/types'

/** Retry notices are a live status line, not transcript content. */
function withoutNotice(items: ChatItem[]): ChatItem[] {
  let end = items.length
  while (end > 0 && items[end - 1].kind === 'notice') end--
  return end === items.length ? items : items.slice(0, end)
}

function applyEvent(items: ChatItem[], event: AgentUiEvent): ChatItem[] {
  switch (event.type) {
    case 'assistant_delta': {
      // Progress means the retry got through: the status line goes away.
      items = withoutNotice(items)
      const last = items[items.length - 1]
      if (last && last.kind === 'assistant' && last.streaming) {
        return [...items.slice(0, -1), { ...last, text: last.text + event.delta }]
      }
      return [...items, { kind: 'assistant', id: crypto.randomUUID(), text: event.delta, streaming: true }]
    }
    case 'assistant_end': {
      const last = items[items.length - 1]
      if (last && last.kind === 'assistant' && last.streaming) {
        return [...items.slice(0, -1), { ...last, streaming: false }]
      }
      return items
    }
    case 'tool_start':
      return [
        ...withoutNotice(items),
        {
          kind: 'tool',
          id: event.id,
          name: event.name,
          label: event.label,
          args: event.args,
          status: 'running'
        }
      ]
    case 'tool_end':
      return withoutNotice(items).map((item) =>
        item.kind === 'tool' && item.id === event.id
          ? { ...item, status: event.isError ? 'error' : 'done', summary: event.summary }
          : item
      )
    case 'retry': {
      // One status line, updated in place: the failed turn is dropped from
      // the transcript, so its partial answer goes as well.
      const kept = withoutNotice(items)
      const trimmed = kept[kept.length - 1]?.kind === 'assistant' ? kept.slice(0, -1) : kept
      return [...trimmed, { kind: 'notice', id: crypto.randomUUID(), text: event.text }]
    }
    case 'run_end': {
      const settled = withoutNotice(items).map((item) =>
        item.kind === 'tool' && item.status === 'running'
          ? { ...item, status: event.error ? ('error' as const) : ('done' as const) }
          : item.kind === 'assistant' && item.streaming
            ? { ...item, streaming: false }
            : item
      )
      if (event.error) {
        // The failed turn was dropped from the transcript, so its partial
        // answer must not stay in the chat either.
        const kept = settled[settled.length - 1]?.kind === 'assistant' ? settled.slice(0, -1) : settled
        return [
          ...kept,
          { kind: 'assistant', id: crypto.randomUUID(), text: event.error, streaming: false, error: true }
        ]
      }
      return settled
    }
    default:
      return items
  }
}

export function useChat(): {
  items: ChatItem[]
  running: boolean
  sessions: SessionSummary[]
  activeSessionId: string
  commands: EngineCommand[]
  submit: (text: string) => void
  stop: () => void
  newSession: () => Promise<void>
  switchSession: (id: string) => Promise<void>
  deleteSession: (id: string) => Promise<void>
} {
  const [items, setItems] = useState<ChatItem[]>([])
  const [running, setRunning] = useState(false)
  const [sessions, setSessions] = useState<SessionSummary[]>([])
  const [activeSessionId, setActiveSessionId] = useState('')
  const [commands, setCommands] = useState<EngineCommand[]>([])

  const refreshSessions = async (): Promise<void> => {
    const view = await window.irpa.sessions.list()
    setSessions(view.sessions)
    setActiveSessionId(view.activeId)
  }

  useEffect(() => {
    // Restore the transcript of the session that was open when the app started.
    void window.irpa.sessions.current().then((view) => setItems(view.items))
    void refreshSessions()
    void window.irpa.agent.commands().then(setCommands)
    const unsubscribe = window.irpa.agent.onEvent((event) => {
      if (event.type === 'run_start') setRunning(true)
      if (event.type === 'run_end') {
        setRunning(false)
        void refreshSessions()
      }
      setItems((prev) => applyEvent(prev, event))
    })
    return unsubscribe
  }, [])

  const send = (text: string): void => {
    const trimmed = text.trim()
    if (!trimmed || running) return
    setItems((prev) => [...prev, { kind: 'user', id: crypto.randomUUID(), text: trimmed }])
    setRunning(true)
    void window.irpa.agent.prompt(trimmed)
  }

  const stop = (): void => {
    window.irpa.agent.abort()
    setRunning(false)
  }

  /**
   * What the user sent. A command the engine knows is run by the engine; every
   * other text goes to the model.
   */
  const submit = (text: string): void => {
    const trimmed = text.trim()
    if (!trimmed || running) return
    const command = commands.find((item) => item.name === trimmed.toLowerCase())
    if (!command) {
      send(trimmed)
      return
    }
    setRunning(true)
    void window.irpa.agent
      .command(command.name)
      .then(async (result) => {
        // The command changed the transcript, so it is read back from the
        // engine instead of being patched up in the renderer.
        const view = await window.irpa.sessions.current()
        setItems([
          ...view.items,
          { kind: 'command', id: crypto.randomUUID(), text: result.message }
        ])
      })
      .catch((error: unknown) => {
        setItems((prev) => [
          ...prev,
          {
            kind: 'command',
            id: crypto.randomUUID(),
            text: `命令失败：${error instanceof Error ? error.message : String(error)}`
          }
        ])
      })
      .finally(() => setRunning(false))
  }

  const newSession = async (): Promise<void> => {
    try {
      const view = await window.irpa.sessions.create()
      setItems(view.items)
      setRunning(false)
      await refreshSessions()
    } catch (error) {
      console.error('[iRPA] 新建会话失败:', error)
    }
  }

  const switchSession = async (id: string): Promise<void> => {
    try {
      const view = await window.irpa.sessions.switch(id)
      setItems(view.items)
      setRunning(false)
      await refreshSessions()
    } catch (error) {
      console.error('[iRPA] 切换会话失败:', error)
    }
  }

  const deleteSession = async (id: string): Promise<void> => {
    try {
      const view = await window.irpa.sessions.remove(id)
      setItems(view.items)
      setRunning(false)
      await refreshSessions()
    } catch (error) {
      console.error('[iRPA] 删除会话失败:', error)
    }
  }

  return {
    items,
    running,
    sessions,
    activeSessionId,
    commands,
    submit,
    stop,
    newSession,
    switchSession,
    deleteSession
  }
}
