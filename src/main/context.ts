import type { AgentMessage } from '@mariozechner/pi-agent-core'
import type {
  AssistantMessage,
  ImageContent,
  TextContent,
  ToolCall,
  ToolResultMessage
} from '@mariozechner/pi-ai'

// Keeps the transcript inside the model's context window while a long task loops.
//
// Every browser_snapshot returns the accessibility tree plus a full-page
// screenshot; the screenshot alone is ~100 KB of base64, which this project's
// gateway bills as ~25k tokens. A dozen snapshots overflow the window.
//
// Long tasks are mostly repetitive loops, so the middle of the transcript is
// cheap to lose. Compression only runs while the transcript is over budget and
// happens in three escalating stages: the middle is reduced to one-line
// digests, then older screenshots near the tail are dropped, then the oldest
// middle steps are dropped outright. The opening task message and the most
// recent messages always stay intact.

/** Characters kept from the text of an old tool result (request path). */
const MIDDLE_TEXT_LIMIT = 300
/** Characters kept from the text of a tool result that is saved to disk. */
const STORAGE_TEXT_LIMIT = 1200
/** Characters kept from an old assistant message. */
const ASSISTANT_TEXT_LIMIT = 200
/** Most recent messages that stay verbatim unless the budget demands otherwise. */
const KEEP_TAIL = 10
/** Characters kept from one tool result in the digest. */
const DIGEST_TOOL_LIMIT = 400
/** Rough conversion, deliberately on the pessimistic side for base64 payloads. */
const CHARS_PER_TOKEN = 4

type Block = TextContent | ImageContent

function blockCost(block: Block): number {
  if (block.type === 'image') return Math.ceil(block.data.length / CHARS_PER_TOKEN)
  return Math.ceil(block.text.length / CHARS_PER_TOKEN)
}

function messageCost(message: AgentMessage): number {
  if (message.role === 'user') {
    return typeof message.content === 'string'
      ? Math.ceil(message.content.length / CHARS_PER_TOKEN)
      : message.content.reduce((sum, block) => sum + blockCost(block), 0)
  }
  if (message.role === 'assistant') {
    return message.content.reduce((sum, block) => {
      if (block.type === 'text') return sum + Math.ceil(block.text.length / CHARS_PER_TOKEN)
      if (block.type === 'thinking') return sum + Math.ceil(block.thinking.length / CHARS_PER_TOKEN)
      return sum + Math.ceil(JSON.stringify(block.arguments ?? {}).length / CHARS_PER_TOKEN)
    }, 0)
  }
  return message.content.reduce((sum, block) => sum + blockCost(block), 0)
}

function estimate(messages: AgentMessage[]): number {
  return messages.reduce((sum, message) => sum + messageCost(message), 0)
}

/** Replace a tool result with a short one-line digest, dropping any screenshot. */
function compactToolResult(message: ToolResultMessage, limit: number): ToolResultMessage {
  const hadImage = message.content.some((block) => block.type === 'image')
  const text = message.content
    .filter((block): block is TextContent => block.type === 'text')
    .map((block) => block.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, limit)
  const note = hadImage ? '（旧截图已省略）' : ''
  return { ...message, content: [{ type: 'text', text: `[${message.toolName}] ${text}${note}` }] }
}

/** Shorten an assistant message's prose; tool calls are kept as-is. */
function compactAssistant(message: AssistantMessage): AssistantMessage {
  const content = message.content.map((block) => {
    if (block.type !== 'text' || block.text.length <= ASSISTANT_TEXT_LIMIT) return block
    return { ...block, text: `${block.text.slice(0, ASSISTANT_TEXT_LIMIT)}…` }
  })
  return { ...message, content }
}

function compactMessage(message: AgentMessage): AgentMessage {
  if (message.role === 'toolResult') return compactToolResult(message, MIDDLE_TEXT_LIMIT)
  if (message.role === 'assistant') return compactAssistant(message)
  return message
}

/**
 * How many leading messages make up the task statement. Dropping those would
 * lose the user's intent, so they are never touched.
 */
function headLength(messages: AgentMessage[]): number {
  let index = 0
  while (index < messages.length && messages[index]!.role === 'user') index++
  return Math.max(index, Math.min(1, messages.length))
}

/**
 * The largest index <= target that starts a step (a user message or an
 * assistant message). Cutting between steps keeps every tool call paired with
 * its tool result.
 */
function alignStepStart(messages: AgentMessage[], target: number): number {
  let index = Math.min(Math.max(target, 0), messages.length)
  while (index > 0 && index < messages.length) {
    const role = messages[index]!.role
    if (role === 'assistant' || role === 'user') break
    index--
  }
  return index
}

/** Group messages into steps: a leading message plus the tool results that follow it. */
function groupSteps(messages: AgentMessage[]): AgentMessage[][] {
  const steps: AgentMessage[][] = []
  for (const message of messages) {
    if (steps.length === 0 || message.role === 'assistant' || message.role === 'user') {
      steps.push([message])
    } else {
      steps[steps.length - 1]!.push(message)
    }
  }
  return steps
}

/** Compress every tool result for storage: screenshots dropped, text shortened. */
export function compactForStorage(messages: AgentMessage[]): AgentMessage[] {
  return messages.map((message) =>
    message.role === 'toolResult' ? compactToolResult(message, STORAGE_TEXT_LIMIT) : message
  )
}

/**
 * The transcript as plain text, for the summarizer behind /compact.
 * Screenshots are dropped and long tool output is shortened, so the digest
 * stays cheap to send.
 */
export function transcriptDigest(messages: AgentMessage[]): string {
  const lines: string[] = []
  for (const message of messages) {
    if (message.role === 'user') {
      const text =
        typeof message.content === 'string'
          ? message.content
          : message.content
              .filter((block): block is TextContent => block.type === 'text')
              .map((block) => block.text)
              .join('\n')
      if (text.trim()) lines.push(`用户: ${text.trim()}`)
    } else if (message.role === 'assistant') {
      const text = message.content
        .filter((block): block is TextContent => block.type === 'text')
        .map((block) => block.text)
        .join('')
        .trim()
      if (text) lines.push(`助手: ${text}`)
      const calls = message.content.filter(
        (block): block is ToolCall => block.type === 'toolCall'
      )
      if (calls.length > 0) {
        lines.push(`助手调用工具: ${calls.map((block) => block.name).join('、')}`)
      }
    } else {
      const text = message.content
        .filter((block): block is TextContent => block.type === 'text')
        .map((block) => block.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, DIGEST_TOOL_LIMIT)
      lines.push(`工具 ${message.toolName}: ${text}`)
    }
  }
  return lines.join('\n')
}

/**
 * Fit the transcript into `budget` tokens. See the file header for the stages.
 * Always returns a transcript whose tool calls stay paired with their results.
 */
export function pruneContext(messages: AgentMessage[], budget: number): AgentMessage[] {
  let result = messages.slice()
  let cost = estimate(result)
  if (cost <= budget || result.length === 0) return result

  const headEnd = headLength(result)
  const tailStart = Math.max(headEnd, alignStepStart(result, result.length - KEEP_TAIL))

  // 1) Reduce the middle to one-line digests.
  for (let i = headEnd; i < tailStart; i++) result[i] = compactMessage(result[i]!)
  cost = estimate(result)

  // 2) Drop older screenshots near the tail (the newest message stays intact).
  for (let i = tailStart; i < result.length - 1 && cost > budget; i++) {
    const message = result[i]!
    if (message.role !== 'toolResult') continue
    const next = compactToolResult(message, MIDDLE_TEXT_LIMIT)
    cost += messageCost(next) - messageCost(message)
    result[i] = next
  }

  // 3) Still over: drop the oldest middle steps, keeping the newest ones that fit.
  if (cost > budget) {
    const head = result.slice(0, headEnd)
    const tail = result.slice(tailStart)
    const steps = groupSteps(result.slice(headEnd, tailStart))
    const fitted: AgentMessage[][] = []
    let used = estimate(head) + estimate(tail)
    for (let i = steps.length - 1; i >= 0; i--) {
      const step = steps[i]!
      const stepCost = estimate(step)
      if (used + stepCost > budget) break
      used += stepCost
      fitted.unshift(step)
    }
    result = [...head, ...fitted.flat(), ...tail]
  }

  return result
}
