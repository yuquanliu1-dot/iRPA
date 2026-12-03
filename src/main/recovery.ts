import { createAssistantMessageEventStream } from '@mariozechner/pi-ai'
import type { AssistantMessage, AssistantMessageEventStream } from '@mariozechner/pi-ai'

/**
 * Classify a failed LLM request.
 *
 * The agent loop stops at the first error, so without a recovery step a single
 * slow or dropped request kills the whole conversation - the user has to
 * resend everything. Failures that are not caused by the user's credentials
 * can be retried on the same transcript.
 */
export type FailureKind =
  | 'timeout'
  | 'network'
  | 'server'
  | 'rate-limit'
  | 'context'
  | 'auth'
  | 'unknown'

const AUTH = /401|403|unauthori[sz]ed|authentication|invalid api key|permission denied|api[- ]key/i
const CONTEXT =
  /context (?:window|length|limit)|maximum context|prompt is too long|too many tokens|input is too long|上下文/i
const RATE_LIMIT = /\b429\b|rate limit|too many requests|请求过于频繁/i
const TIMEOUT = /timed out|timeout|etimedout|请求超时/i
const NETWORK = /econnreset|econnrefused|epipe|socket hang up|connection error|fetch failed|network|网络/i
const SERVER = /overloaded|\b5\d\d\b|internal server error|bad gateway|service unavailable|gateway timeout|upstream/i

export function classifyFailure(message: string): FailureKind {
  const text = message ?? ''
  if (AUTH.test(text)) return 'auth'
  if (CONTEXT.test(text)) return 'context'
  if (RATE_LIMIT.test(text)) return 'rate-limit'
  if (TIMEOUT.test(text)) return 'timeout'
  if (NETWORK.test(text)) return 'network'
  if (SERVER.test(text)) return 'server'
  return 'unknown'
}

/** Wrong credentials need the user; everything else can be retried as is. */
export function isRecoverable(kind: FailureKind): boolean {
  return kind !== 'auth'
}

/** Short label for the chat, so the user knows what the app is waiting for. */
export function describeFailure(kind: FailureKind): string {
  switch (kind) {
    case 'timeout':
      return '请求超时'
    case 'network':
      return '网络中断'
    case 'server':
      return '服务端错误'
    case 'rate-limit':
      return '请求过于频繁'
    case 'context':
      return '上下文超出模型限制'
    case 'auth':
      return '渠道鉴权失败'
    default:
      return '请求失败'
  }
}

/** Wait before the next attempt: 3s, 9s, 27s. */
export function backoffMs(attempt: number): number {
  return Math.min(27_000, 3000 * 3 ** Math.max(0, attempt - 1))
}

/** Reported when the response stream stops delivering data. */
export const STALL_MESSAGE = '响应流中断：长时间没有收到数据'

/** How long the response stream may stay silent before the request is cut off. */
export const STREAM_IDLE_MS = 180_000

/**
 * Watch a response stream. The request timeout of the SDK only covers the
 * response headers, so a relay that accepts the request and then goes quiet
 * would hang the run forever. Such a stream is cut off and reported as a
 * failure, which the run loop can retry.
 */
export function guardStream(
  inner: AssistantMessageEventStream,
  controller: AbortController,
  idleMs: number
): AssistantMessageEventStream {
  const out = createAssistantMessageEventStream()
  let timer: NodeJS.Timeout | undefined
  let settled = false
  let partial: AssistantMessage | undefined

  const stop = (): void => {
    settled = true
    clearTimeout(timer)
  }

  const failed = (message: string): AssistantMessage =>
    ({
      ...(partial ?? { role: 'assistant', content: [] }),
      stopReason: 'error',
      errorMessage: message,
      timestamp: Date.now()
    }) as AssistantMessage

  const arm = (): void => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (settled) return
      stop()
      controller.abort()
      out.push({ type: 'error', reason: 'error', error: failed(STALL_MESSAGE) })
      out.end()
    }, idleMs)
  }

  void (async () => {
    try {
      for await (const event of inner) {
        if (settled) break
        if (event.type === 'error') {
          stop()
          out.push(event)
          out.end()
          return
        }
        if ('partial' in event) partial = event.partial
        // The timer only runs once the stream has started: the request
        // timeout covers the wait for the first byte.
        arm()
        out.push(event)
        if (event.type === 'done') {
          stop()
          out.end()
          return
        }
      }
      // The inner stream ended without a terminal event.
      if (!settled) {
        stop()
        out.push({ type: 'error', reason: 'error', error: failed('响应流意外结束') })
        out.end()
      }
    } catch (error) {
      stop()
      out.push({
        type: 'error',
        reason: 'error',
        error: failed(error instanceof Error ? error.message : String(error))
      })
      out.end()
    }
  })()

  return out
}
