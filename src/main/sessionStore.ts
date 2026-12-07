import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { AgentMessage } from '@mariozechner/pi-agent-core'
import type { SessionSummary } from '../shared/types'
import { COMPACT_MARKER } from './commands'

/** One conversation: its transcript plus the metadata the history list shows. */
export interface StoredSession {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: AgentMessage[]
}

interface SessionFile {
  activeId: string
  sessions: StoredSession[]
}

/** Keeps the history file from growing without bound; the oldest go first. */
const MAX_SESSIONS = 50
const TITLE_LIMIT = 28

let cache: SessionFile | null = null

function sessionFile(): string {
  return path.join(app.getPath('userData'), 'irpa-sessions.json')
}

function load(): SessionFile {
  if (cache) return cache
  try {
    const raw = JSON.parse(fs.readFileSync(sessionFile(), 'utf8')) as SessionFile
    cache = {
      activeId: raw.activeId ?? '',
      sessions: Array.isArray(raw.sessions) ? raw.sessions : []
    }
  } catch {
    cache = { activeId: '', sessions: [] }
  }
  if (!cache.sessions.some((session) => session.id === cache!.activeId)) {
    cache.activeId = cache.sessions[0]?.id ?? ''
  }
  return cache
}

function persist(): void {
  if (!cache) return
  fs.mkdirSync(path.dirname(sessionFile()), { recursive: true })
  fs.writeFileSync(sessionFile(), JSON.stringify(cache), { mode: 0o600 })
}

/** The title of a session is the first thing the user asked for. */
function deriveTitle(messages: AgentMessage[]): string {
  for (const message of messages) {
    if (message.role !== 'user') continue
    const text =
      typeof message.content === 'string'
        ? message.content
        : message.content
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
            .join(' ')
    // A compacted summary is not the task the session is about, so the
    // session keeps the title it already has.
    if (text.startsWith(COMPACT_MARKER)) return ''
    const trimmed = text.replace(/\s+/g, ' ').trim()
    if (trimmed) return trimmed.length > TITLE_LIMIT ? `${trimmed.slice(0, TITLE_LIMIT)}…` : trimmed
    break
  }
  return ''
}

export function listSessions(): SessionSummary[] {
  return load()
    .sessions.slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((session) => ({
      id: session.id,
      title: session.title,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length
    }))
}

export function getSession(id: string): StoredSession | undefined {
  return load().sessions.find((session) => session.id === id)
}

export function getActiveSessionId(): string {
  return load().activeId
}

export function setActiveSession(id: string): void {
  const store = load()
  if (!store.sessions.some((session) => session.id === id)) return
  store.activeId = id
  persist()
}

/** The active session, created on demand so the agent always has one. */
export function getActiveSession(): StoredSession {
  const store = load()
  const active = store.sessions.find((session) => session.id === store.activeId)
  if (active) return active
  return createSession()
}

export function createSession(): StoredSession {
  const store = load()
  const now = Date.now()
  const session: StoredSession = {
    id: `s-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title: '新对话',
    createdAt: now,
    updatedAt: now,
    messages: []
  }
  store.sessions.push(session)
  store.activeId = session.id
  // Oldest sessions fall off the end once the history is full.
  while (store.sessions.length > MAX_SESSIONS) {
    const oldest = store.sessions.reduce((a, b) => (a.updatedAt <= b.updatedAt ? a : b))
    store.sessions = store.sessions.filter((s) => s.id !== oldest.id)
  }
  persist()
  return session
}

/** Store the transcript of a session and refresh its title and timestamp. */
export function saveMessages(id: string, messages: AgentMessage[]): void {
  const session = getSession(id)
  if (!session) return
  session.messages = messages
  session.updatedAt = Date.now()
  // A cleared or compacted transcript keeps the title the session already had.
  session.title = deriveTitle(messages) || session.title
  persist()
}

export function deleteSession(id: string): void {
  const store = load()
  const wasActive = store.activeId === id
  store.sessions = store.sessions.filter((session) => session.id !== id)
  if (wasActive) {
    const newest = store.sessions.slice().sort((a, b) => b.updatedAt - a.updatedAt)[0]
    store.activeId = newest?.id ?? ''
  }
  persist()
}
