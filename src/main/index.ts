import { app, BrowserWindow, ipcMain } from 'electron'
import { join } from 'node:path'
import type { LlmTestInput, LlmTestResult, Rect } from '../shared/types'
import { setupAgent, type AgentRuntime } from './agent'
import { BrowserPane } from './browser'
import { ENGINE_COMMANDS } from './commands'
import {
  addBookmark,
  editBookmark,
  listBookmarks,
  removeBookmark,
  subscribe as subscribeBookmarks
} from './bookmarkStore'
import { getChannelById, getView, save, type ChannelWithKey } from './configStore'
import { getActiveSessionId } from './sessionStore'
import { testChannel } from './llm'
import { PlaywrightBridge } from './pw'

let mainWindow: BrowserWindow | null = null
let browserPane: BrowserPane | null = null
let agentRuntime: AgentRuntime | null = null
// One bridge for the whole app: a second CDP connection would be a second
// socket into the same browser.
let playwrightBridge: PlaywrightBridge | null = null

app.setName('iRPA')

// Playwright attaches to the running app over CDP to drive the embedded browser.
app.commandLine.appendSwitch('remote-debugging-port', '0')

// Electron sends no Sec-CH-UA* client hints by default, which on its own
// tells a bot-detection system this is not a Chrome. The hints are filled in
// per page in fingerprint.ts.
app.commandLine.appendSwitch('enable-features', 'UserAgentClientHint')

/** Dev server URL of the renderer, empty in a packaged build. */
function rendererUrl(): string {
  return process.env['ELECTRON_RENDERER_URL'] ?? ''
}

async function resolveTestChannel(input: LlmTestInput): Promise<LlmTestResult> {
  if (!input?.model?.trim()) return { ok: false, error: '请填写模型名称' }
  const stored = input.channelId ? getChannelById(input.channelId) : undefined
  const apiKey = input.apiKey?.trim() || stored?.apiKey || ''
  if (!apiKey) return { ok: false, error: '请填写 API Key' }
  if (input.provider === 'openai-compatible' && !input.baseUrl?.trim()) {
    return { ok: false, error: 'OpenAI 兼容渠道必须填写 Base URL' }
  }
  const channel: ChannelWithKey = {
    id: input.channelId || 'test',
    name: 'test',
    provider: input.provider,
    model: input.model.trim(),
    ...(input.baseUrl?.trim() ? { baseUrl: input.baseUrl.trim() } : {}),
    ...(input.maxTokens !== undefined ? { maxTokens: input.maxTokens } : {}),
    ...(input.contextWindow !== undefined ? { contextWindow: input.contextWindow } : {}),
    apiKey
  }
  return testChannel(channel)
}

function registerIpc(): void {
  ipcMain.handle('config:get', () => getView())
  ipcMain.handle('config:save', (_event, input) => save(input))
  ipcMain.handle('config:test', (_event, input: LlmTestInput) => resolveTestChannel(input))

  ipcMain.handle('agent:prompt', async (_event, text: string) => {
    if (!agentRuntime) throw new Error('Agent 未初始化')
    await agentRuntime.prompt(text)
  })
  ipcMain.on('agent:abort', () => agentRuntime?.abort())
  ipcMain.handle('agent:commands', () => ENGINE_COMMANDS)
  ipcMain.handle('agent:command', async (_event, name: string) => {
    if (!agentRuntime) throw new Error('Agent 未初始化')
    return agentRuntime.command(name)
  })

  ipcMain.handle('session:list', () => ({
    activeId: getActiveSessionId(),
    sessions: agentRuntime?.listSessions() ?? []
  }))
  ipcMain.handle('session:current', () => agentRuntime?.current())
  ipcMain.handle('session:create', () => agentRuntime?.newSession())
  ipcMain.handle('session:switch', (_event, id: string) => agentRuntime?.switchSession(id))
  ipcMain.handle('session:remove', (_event, id: string) => agentRuntime?.deleteSession(id))

  ipcMain.on('browser:setBounds', (_event, rect: Rect) => browserPane?.setBounds(rect))
  ipcMain.on('browser:setVisible', (_event, visible: boolean) => browserPane?.setVisible(visible))
  ipcMain.handle('browser:navigate', (_event, url: string) => browserPane!.navigate(url))
  ipcMain.handle('browser:back', () => browserPane!.back())
  ipcMain.handle('browser:forward', () => browserPane!.forward())
  ipcMain.handle('browser:reload', () => browserPane!.reload())
  ipcMain.handle('browser:fitWidth', () => browserPane!.fitWidth())
  ipcMain.on('browser:setMuted', (_event, muted: boolean) => browserPane?.setMuted(muted))
  ipcMain.on('browser:setOverlay', (_event, enabled: boolean) => browserPane?.setOverlay(enabled))
  ipcMain.handle('browser:getState', () => browserPane!.getState())
  ipcMain.handle('browser:getViewState', () => browserPane!.getViewState())

  ipcMain.handle('bookmark:list', () => listBookmarks())
  ipcMain.handle('bookmark:add', (_event, input: { url: string; title?: string }) => {
    addBookmark(input)
    return listBookmarks()
  })
  ipcMain.handle('bookmark:remove', (_event, id: string) => {
    removeBookmark(id)
    return listBookmarks()
  })
  ipcMain.handle('bookmark:edit', (_event, id: string, input: { title?: string; url?: string }) => {
    editBookmark(id, input)
    return listBookmarks()
  })
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1080,
    minHeight: 680,
    title: 'iRPA',
    backgroundColor: '#ffffff',
    show: false,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.mjs'),
      contextIsolation: true,
      sandbox: false,
      nodeIntegration: false,
      spellcheck: false
    }
  })
  mainWindow = win

  const pw = (playwrightBridge ??= new PlaywrightBridge(app.getPath('userData'), rendererUrl))
  browserPane = new BrowserPane(win, pw)
  // Registered before the agent, so a bookmark the agent adds reaches the UI.
  const unsubscribeBookmarks = subscribeBookmarks((bookmarks) => {
    if (!win.isDestroyed()) win.webContents.send('bookmark:changed', bookmarks)
  })
  agentRuntime = setupAgent(browserPane, (event) => {
    if (!win.isDestroyed()) win.webContents.send('agent:event', event)
  })
  void pw.connect().catch((error) => {
    console.error('[iRPA] Playwright 连接失败:', error)
  })

  win.on('ready-to-show', () => win.show())
  win.on('closed', () => {
    unsubscribeBookmarks()
    mainWindow = null
    browserPane = null
    agentRuntime = null
  })

  const devUrl = rendererUrl()
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  // The handlers live for the whole app, so they are registered once. A second
  // window (macOS dock click) must not register them again.
  registerIpc()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
