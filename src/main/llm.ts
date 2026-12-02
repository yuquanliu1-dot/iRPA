import { complete, getModel } from '@mariozechner/pi-ai'
import type { Model } from '@mariozechner/pi-ai'
import type { LlmProvider, LlmTestResult } from '../shared/types'
import type { ChannelWithKey } from './configStore'

const API_BY_PROVIDER: Record<LlmProvider, string> = {
  anthropic: 'anthropic-messages',
  openai: 'openai-completions',
  google: 'google-generative-ai',
  'openai-compatible': 'openai-completions'
}

const DEFAULT_BASE_URL: Record<LlmProvider, string> = {
  anthropic: 'https://api.anthropic.com',
  openai: 'https://api.openai.com/v1',
  google: 'https://generativelanguage.googleapis.com',
  'openai-compatible': ''
}

function normalizeBaseUrl(url: string | undefined, provider: LlmProvider): string {
  const value = (url ?? '').trim().replace(/\/+$/, '')
  return value || DEFAULT_BASE_URL[provider]
}

/**
 * Build a pi-ai model for a channel. Catalog models (getModel) win when the id is known;
 * otherwise a minimal model is synthesized so gateway/custom aliases still work.
 *
 * The channel's maxTokens (output cap) and contextWindow (total budget) override
 * the catalog values when set - a gateway may expose a different model under the
 * same name, or serve one model under several aliases.
 */
export function buildModel(channel: ChannelWithKey): Model<any> {
  const limits = {
    ...(channel.maxTokens !== undefined ? { maxTokens: channel.maxTokens } : {}),
    ...(channel.contextWindow !== undefined ? { contextWindow: channel.contextWindow } : {})
  }

  if (channel.provider !== 'openai-compatible') {
    const builtin = (getModel as (p: string, id: string) => Model<any> | undefined)(
      channel.provider,
      channel.model
    )
    if (builtin) {
      const baseUrl = channel.baseUrl?.trim().replace(/\/+$/, '')
      return { ...builtin, ...limits, ...(baseUrl ? { baseUrl } : {}) }
    }
  }

  const provider = channel.provider
  return {
    id: channel.model,
    name: channel.model,
    api: API_BY_PROVIDER[provider],
    provider,
    baseUrl: normalizeBaseUrl(channel.baseUrl, provider),
    reasoning: false,
    input: ['text', 'image'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: channel.contextWindow ?? 200000,
    maxTokens: channel.maxTokens ?? 8192,
    ...(provider === 'anthropic' ? { compat: { allowEmptySignature: true } } : {})
  } as Model<any>
}

/** Send a minimal completion to verify credentials/model/baseUrl. */
export async function testChannel(channel: ChannelWithKey): Promise<LlmTestResult> {
  const started = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 30_000)
  try {
    await complete(
      buildModel(channel),
      { messages: [{ role: 'user', content: 'Reply with exactly: OK', timestamp: Date.now() }] },
      { apiKey: channel.apiKey, signal: controller.signal, maxTokens: 32 } as any
    )
    return { ok: true, latencyMs: Date.now() - started }
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : String(error)
    }
  } finally {
    clearTimeout(timer)
  }
}
