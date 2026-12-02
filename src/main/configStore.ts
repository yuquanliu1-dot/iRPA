import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type {
  LlmChannelInput,
  LlmChannelView,
  LlmConfigInput,
  LlmConfigView,
  LlmProvider
} from '../shared/types'
import { LLM_PROVIDERS } from '../shared/types'
import { buildModel } from './llm'

export interface ChannelWithKey {
  id: string
  name: string
  provider: LlmProvider
  model: string
  baseUrl?: string
  maxTokens?: number
  contextWindow?: number
  apiKey: string
}

interface StoredChannel {
  id: string
  name: string
  provider: LlmProvider
  model: string
  baseUrl?: string
  maxTokens?: number
  contextWindow?: number
  /** "enc:<base64>" (safeStorage) or "plain:<base64>" (fallback when OS encryption is unavailable). */
  apiKey: string
}

interface StoredConfig {
  defaultChannelId: string
  channels: StoredChannel[]
}

const EMPTY_CONFIG: StoredConfig = { defaultChannelId: '', channels: [] }

/** pi-ai clamps the request's max_tokens to this, so a larger stored value can never be an output cap. */
const MAX_USEFUL_MAX_TOKENS = 32_000

let cache: StoredConfig | null = null

function configFile(): string {
  return path.join(app.getPath('userData'), 'irpa-config.json')
}

/**
 * Channels saved before the two limits were separated stored the context window
 * in maxTokens (the field label did not say which one it was). Anything above
 * what the request layer accepts is therefore the context window.
 */
function migrateChannel(channel: StoredChannel): StoredChannel {
  if (
    channel.maxTokens !== undefined &&
    channel.maxTokens > MAX_USEFUL_MAX_TOKENS &&
    channel.contextWindow === undefined
  ) {
    const { maxTokens: _dropped, ...rest } = channel
    return { ...rest, contextWindow: channel.maxTokens }
  }
  return channel
}

function loadConfig(): StoredConfig {
  if (cache) return cache
  let config: StoredConfig
  let migrated = false
  try {
    const raw = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as StoredConfig
    if (!Array.isArray(raw.channels)) throw new Error('bad config')
    const channels = raw.channels.map((channel) => {
      const next = migrateChannel(channel)
      if (next !== channel) migrated = true
      return next
    })
    config = { defaultChannelId: raw.defaultChannelId ?? '', channels }
  } catch {
    config = { ...EMPTY_CONFIG }
  }
  cache = config
  if (migrated) {
    try {
      persist(config)
    } catch (error) {
      console.error('[iRPA] 迁移旧渠道配置失败:', error)
    }
  }
  return config
}

function persist(config: StoredConfig): void {
  cache = config
  fs.mkdirSync(path.dirname(configFile()), { recursive: true })
  fs.writeFileSync(configFile(), JSON.stringify(config, null, 2), { mode: 0o600 })
}

function encryptKey(key: string): string {
  if (!key) return ''
  try {
    if (safeStorage.isEncryptionAvailable()) {
      return 'enc:' + safeStorage.encryptString(key).toString('base64')
    }
  } catch {
    // fall through to plain marker
  }
  return 'plain:' + Buffer.from(key, 'utf8').toString('base64')
}

function decryptKey(stored: string): string {
  if (!stored) return ''
  try {
    if (stored.startsWith('enc:')) {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'))
    }
    if (stored.startsWith('plain:')) {
      return Buffer.from(stored.slice(6), 'base64').toString('utf8')
    }
    return stored
  } catch {
    return ''
  }
}

export function maskApiKey(key: string): string {
  if (!key) return ''
  return key.length > 8 ? `${key.slice(0, 4)}****${key.slice(-4)}` : '****'
}

export function getChannels(): ChannelWithKey[] {
  return loadConfig().channels.map((c) => ({
    ...c,
    apiKey: decryptKey(c.apiKey)
  }))
}

export function getActiveChannel(): ChannelWithKey {
  const config = loadConfig()
  const channels = getChannels()
  if (channels.length === 0) {
    throw new Error('尚未配置 LLM 渠道，请先在设置中新增渠道')
  }
  const active = channels.find((c) => c.id === config.defaultChannelId) ?? channels[0]!
  if (!active.apiKey) {
    throw new Error(`LLM 渠道「${active.name || active.id}」缺少 API Key，请在设置中补全`)
  }
  return active
}

export function getChannelById(id: string): ChannelWithKey | undefined {
  return getChannels().find((c) => c.id === id)
}

export function getView(): LlmConfigView {
  const config = loadConfig()
  return {
    defaultChannelId: config.defaultChannelId || config.channels[0]?.id || '',
    channels: config.channels.map(
      (c): LlmChannelView => ({
        id: c.id,
        name: c.name,
        provider: c.provider,
        model: c.model,
        ...(c.baseUrl ? { baseUrl: c.baseUrl } : {}),
        ...(c.maxTokens !== undefined ? { maxTokens: c.maxTokens } : {}),
        ...(c.contextWindow !== undefined ? { contextWindow: c.contextWindow } : {}),
        resolvedContextWindow: buildModel({ ...c, apiKey: '' }).contextWindow,
        apiKeyMasked: maskApiKey(decryptKey(c.apiKey)),
        hasApiKey: !!c.apiKey
      })
    )
  }
}

function validateChannel(input: LlmChannelInput): void {
  if (!input.id) throw new Error('渠道缺少 id')
  if (!input.name?.trim()) throw new Error('渠道名称不能为空')
  if (!LLM_PROVIDERS.includes(input.provider)) throw new Error(`不支持的 provider: ${input.provider}`)
  if (!input.model?.trim()) throw new Error('模型名称不能为空')
  if (input.provider === 'openai-compatible' && !input.baseUrl?.trim()) {
    throw new Error('OpenAI 兼容渠道必须填写 Base URL')
  }
  if (
    input.maxTokens !== undefined &&
    (!Number.isInteger(input.maxTokens) || input.maxTokens <= 0)
  ) {
    throw new Error('单次输出上限必须是正整数')
  }
  if (
    input.contextWindow !== undefined &&
    (!Number.isInteger(input.contextWindow) || input.contextWindow <= 0)
  ) {
    throw new Error('上下文窗口必须是正整数')
  }
  if (
    input.contextWindow !== undefined &&
    input.maxTokens !== undefined &&
    input.contextWindow <= input.maxTokens
  ) {
    throw new Error('上下文窗口必须大于单次输出上限')
  }
}

/** Merge by id, keep stored API keys when the input omits them, then persist. */
export function save(input: LlmConfigInput): LlmConfigView {
  if (!input || !Array.isArray(input.channels) || input.channels.length === 0) {
    throw new Error('至少需要配置一个 LLM 渠道')
  }
  const stored = new Map(loadConfig().channels.map((c) => [c.id, c]))

  const channels: StoredChannel[] = input.channels.map((c) => {
    validateChannel(c)
    const existing = stored.get(c.id)
    const nextKey = c.apiKey?.trim() ? encryptKey(c.apiKey.trim()) : (existing?.apiKey ?? '')
    if (!nextKey) throw new Error(`渠道「${c.name}」缺少 API Key`)
    return {
      id: c.id,
      name: c.name.trim(),
      provider: c.provider,
      model: c.model.trim(),
      ...(c.baseUrl?.trim() ? { baseUrl: c.baseUrl.trim() } : {}),
      ...(c.maxTokens !== undefined ? { maxTokens: c.maxTokens } : {}),
      ...(c.contextWindow !== undefined ? { contextWindow: c.contextWindow } : {}),
      apiKey: nextKey
    }
  })

  const defaultChannelId = channels.some((c) => c.id === input.defaultChannelId)
    ? input.defaultChannelId
    : channels[0]!.id

  persist({ defaultChannelId, channels })
  return getView()
}
