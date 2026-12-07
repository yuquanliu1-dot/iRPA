import type { EngineCommand } from '../shared/types'

/**
 * The commands the engine runs itself. They never reach the model: the
 * renderer sends them to the main process, which does the work and reports
 * back what it did.
 */
export const ENGINE_COMMANDS: EngineCommand[] = [
  { name: '/clear', description: '清空当前会话的上下文，从头开始' },
  { name: '/compact', description: '把当前对话压缩成一段摘要，保留要点' },
  { name: '/help', description: '查看可用命令' }
]

/**
 * Marks the transcript entry that holds a compacted summary, so the chat shows
 * it as an engine card instead of a message the user wrote.
 */
export const COMPACT_MARKER = '[上下文压缩摘要]'
