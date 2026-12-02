import fs from 'node:fs'
import path from 'node:path'
import playwright from 'playwright-core'
import type { Browser, Page } from 'playwright-core'

const { chromium } = playwright

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Connects Playwright to the running Electron app over CDP so the agent can
 * drive the embedded browser view with Playwright's locator engine instead of
 * hand-rolled DOM walking and raw input events.
 */
export class PlaywrightBridge {
  private browser: Browser | null = null
  private pending: Promise<Browser> | null = null

  /**
   * @param userDataDir Electron user data dir (holds the DevToolsActivePort file)
   * @param rendererUrl URL of the app renderer, used to tell it apart from the browser view
   */
  constructor(
    private readonly userDataDir: string,
    private readonly rendererUrl: () => string
  ) {}

  async connect(): Promise<void> {
    await this.browserInstance()
  }

  private async browserInstance(): Promise<Browser> {
    if (this.browser?.isConnected()) return this.browser
    if (!this.pending) {
      this.pending = this.open().finally(() => {
        this.pending = null
      })
    }
    return this.pending
  }

  private async open(): Promise<Browser> {
    const port = await this.debugPort()
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
    this.browser = browser
    return browser
  }

  /** Chromium writes the chosen port into <userDataDir>/DevToolsActivePort. */
  private async debugPort(): Promise<number> {
    const file = path.join(this.userDataDir, 'DevToolsActivePort')
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const [line] = fs.readFileSync(file, 'utf8').split('\n')
        const port = Number(line?.trim())
        if (Number.isInteger(port) && port > 0) return port
      } catch {
        // not written yet
      }
      await sleep(100)
    }
    throw new Error('无法获取 Electron 调试端口（DevToolsActivePort）')
  }

  /** The embedded browser view target, never the app renderer. */
  async viewPage(currentUrl: string): Promise<Page> {
    const browser = await this.browserInstance()
    const renderer = this.rendererUrl()
    const pages = browser.contexts().flatMap((context) => context.pages())
    const candidates = pages.filter((page) => {
      const url = page.url()
      if (!url) return false
      if (renderer && (url === renderer || url.startsWith(renderer))) return false
      return !url.includes('out/renderer/index.html')
    })
    const exact = candidates.find((page) => page.url() === currentUrl)
    const page = exact ?? candidates[0]
    if (!page) throw new Error('未找到内嵌浏览器页面')
    return page
  }
}
