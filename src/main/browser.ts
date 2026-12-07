import { WebContentsView } from 'electron'
import type { BrowserWindow, WebContents } from 'electron'
import type { Locator, Page } from 'playwright-core'
import { canonicalUrl, type BrowserState, type Rect } from '../shared/types'
import { collectElements, parseAriaTree, type SnapshotElement } from './aria'
import { applyChromeFingerprint, chromeUserAgent } from './fingerprint'
import {
  humanClick,
  humanDrag,
  humanPause,
  humanPressKey,
  humanScroll,
  humanType,
  keyHold,
  onHumanEvent,
  scrollIntoView
} from './human'
import { OverlayView } from './overlayView'
import { PlaywrightBridge } from './pw'

// Electron's own UA carries "Electron/x"; a real Chrome UA is used instead,
// and the client hints are filled in per page (see fingerprint.ts).
const CHROME_USER_AGENT = chromeUserAgent(process.versions.chrome ?? '131.0.0.0')

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

export interface PageSnapshot {
  url: string
  title: string
  viewport: { w: number; h: number }
  scroll: { x: number; y: number; maxY: number }
  elements: SnapshotElement[]
  text: string
}

/** How the agent addresses an element: a snapshot ref, or a semantic Playwright locator. */
export interface ElementTarget {
  /** Ref from browser_snapshot, e.g. "e48". Resolves to exactly one element. */
  ref?: string
  role?: string
  name?: string
  text?: string
  /** 1-based index among the matches, when a text/role lookup is not unique. */
  nth?: number
}

/** A drag endpoint: an element to grab, or a point on the last screenshot. */
export interface DragPoint extends ElementTarget {
  /** Horizontal position in screenshot pixels. */
  imageX?: number
  /** Vertical position in screenshot pixels. */
  imageY?: number
}

/** A screenshot plus the page coordinates it was taken at. */
export interface PageImage {
  data: string
  /** Width of the image in pixels. */
  width: number
  height: number
  /** Viewport size in CSS pixels at the moment of the capture. */
  viewportWidth: number
  viewportHeight: number
}

export class BrowserPane {
  readonly view: WebContentsView
  private readonly win: BrowserWindow
  private readonly overlay: OverlayView
  private bounds: Rect = { x: 0, y: 0, width: 0, height: 0 }
  private visible = false
  private overlayVisible = false
  private fitTimer: NodeJS.Timeout | undefined
  private logs: string[] = []
  private logsAttached = false
  /** Size of the last screenshot and the viewport it was taken at. */
  private lastShot: {
    imageWidth: number
    imageHeight: number
    cssWidth: number
    cssHeight: number
  } | null = null

  constructor(win: BrowserWindow, private readonly pw: PlaywrightBridge) {
    this.win = win
    this.view = new WebContentsView({
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false }
    })
    this.view.setBackgroundColor('#ffffff')
    this.view.webContents.setUserAgent(CHROME_USER_AGENT)
    win.contentView.addChildView(this.view)
    // A child window stacked above the page, drawing what the agent does.
    this.overlay = new OverlayView(win)
    // Every pointer and keyboard action is drawn on the overlay, in the
    // coordinates of the page (the overlay maps them itself).
    onHumanEvent((event) => this.overlay.push(event, this.view.webContents.getZoomFactor()))
    this.applyLayout()
    this.wireEvents()
    void this.view.webContents.loadURL('about:blank').catch(() => undefined)
  }

  get webContents(): WebContents {
    return this.view.webContents
  }

  private wireEvents(): void {
    const wc = this.view.webContents
    const push = (): void => this.pushState()
    wc.on('did-navigate', push)
    wc.on('did-navigate-in-page', push)
    wc.on('page-title-updated', push)
    wc.on('did-start-loading', push)
    wc.on('did-stop-loading', push)
    wc.setWindowOpenHandler(({ url }) => {
      void this.navigate(url)
      return { action: 'deny' }
    })
  }

  private pushState(): void {
    if (this.win.isDestroyed()) return
    this.win.webContents.send('browser:state', this.getState())
  }

  getState(): BrowserState {
    const wc = this.view.webContents
    return {
      url: wc.getURL(),
      title: wc.getTitle(),
      loading: wc.isLoading(),
      canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward(),
      muted: wc.isAudioMuted(),
      overlay: this.overlayVisible
    }
  }

  /** Turn the pointer and keyboard visualisation on or off. */
  setOverlay(enabled: boolean): void {
    this.overlayVisible = enabled
    this.applyLayout()
    this.pushState()
  }

  setMuted(muted: boolean): void {
    this.view.webContents.setAudioMuted(muted)
    this.pushState()
  }

  /** The native view's visibility and bounds, for diagnostics. */
  getViewState(): { visible: boolean; bounds: Rect } {
    return { visible: this.visible, bounds: { ...this.bounds } }
  }

  setBounds(rect: Rect): void {
    const [winWidth, winHeight] = this.win.getContentSize()
    this.bounds = {
      x: Math.max(0, Math.round(rect.x)),
      y: Math.max(0, Math.round(rect.y)),
      width: Math.max(1, Math.min(Math.round(rect.width), winWidth - Math.round(rect.x))),
      height: Math.max(1, Math.min(Math.round(rect.height), winHeight - Math.round(rect.y)))
    }
    this.applyLayout()
    // Re-fit the page zoom after the user finishes resizing the pane.
    clearTimeout(this.fitTimer)
    this.fitTimer = setTimeout(() => void this.fitToWidth(), 350)
  }

  setVisible(visible: boolean): void {
    this.visible = visible
    this.applyLayout()
  }

  private applyLayout(): void {
    try {
      this.view.setVisible(this.visible)
    } catch {
      // setVisible unavailable on older Electron; bounds still control placement
    }
    if (this.visible) this.view.setBounds(this.bounds)
    this.overlay.setBounds(this.bounds)
    this.overlay.setEnabled(this.overlayVisible && this.visible)
  }

  /** Public hook for the toolbar button: zoom the page to fit the pane width. */
  async fitWidth(): Promise<void> {
    await this.fitToWidth()
  }

  async navigate(rawUrl: string): Promise<BrowserState> {
    const url = normalizeUrl(rawUrl)
    // Touch the page first, so the fingerprint and the log listeners are in
    // place before the navigation starts. Browsing must not depend on
    // Playwright being available, so a failure here is not fatal.
    await this.page().catch(() => undefined)
    try {
      await this.withLoadTimeout(this.view.webContents.loadURL(url), url)
    } catch (error) {
      // Sites frequently redirect during the initial load (login bounce, SPA
      // route guard). Chromium then cancels the original navigation and
      // loadURL rejects with ERR_FAILED even though the redirect lands on a
      // working page. Let it settle, and only report the failure when the
      // view is still on the URL we asked for.
      await this.waitForIdle(5_000)
      const landed = this.view.webContents.getURL()
      const moved =
        landed !== '' &&
        landed !== 'about:blank' &&
        !landed.startsWith('chrome-error://') &&
        canonicalUrl(landed) !== canonicalUrl(url)
      if (!moved) throw error
    }
    await sleep(300)
    await this.fitToWidth()
    return this.getState()
  }

  async back(): Promise<BrowserState> {
    this.view.webContents.navigationHistory.goBack()
    await this.waitForIdle(10_000)
    return this.getState()
  }

  async forward(): Promise<BrowserState> {
    this.view.webContents.navigationHistory.goForward()
    await this.waitForIdle(10_000)
    return this.getState()
  }

  async reload(): Promise<BrowserState> {
    this.view.webContents.reload()
    await this.waitForIdle(10_000)
    return this.getState()
  }

  private async withLoadTimeout(promise: Promise<void>, url: string): Promise<void> {
    promise.catch(() => undefined)
    let timer: NodeJS.Timeout | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`加载超时: ${url}`)), 30_000)
    })
    try {
      await Promise.race([promise, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  /** Wait until the page is no longer loading, or the timeout elapses. */
  async waitForIdle(timeoutMs = 10_000): Promise<void> {
    const wc = this.view.webContents
    if (!wc.isLoading()) {
      await sleep(300)
      await this.fitToWidth()
      return
    }
    await new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        wc.off('did-stop-loading', done)
        resolve()
      }
      const timer = setTimeout(done, timeoutMs)
      wc.once('did-stop-loading', done)
    })
    await sleep(300)
    await this.fitToWidth()
  }

  /**
   * Chrome-style page zoom (like the browser's "Fit to width"): when the page's
   * layout is wider than the viewport, shrink the zoom so the whole layout fits.
   * Some sites clip their fixed-width layout with an overflow:hidden wrapper, so
   * the document scrollWidth stays at viewport width - also measure those
   * clipped layout containers directly. Only shrinks, never enlarges.
   */
  private async fitToWidth(): Promise<void> {
    try {
      const wc = this.view.webContents
      // Always measure with the page at 100% so the result does not feed back
      // into itself (a zoomed-out page reports a wider CSS viewport).
      if (wc.getZoomFactor() !== 1) {
        wc.setZoomFactor(1)
        await sleep(60)
      }
      const metrics = (await wc.executeJavaScript(
        `(() => {
          const iw = innerWidth;
          const ih = innerHeight;
          let content = Math.max(
            document.documentElement ? document.documentElement.scrollWidth : 0,
            document.body ? document.body.scrollWidth : 0
          );
          // Layout that sticks out of the viewport: a fixed-width wrapper
          // clipped by an overflow:hidden ancestor is cut off on both sides,
          // and scrollWidth does not report it.
          let left = 0;
          let right = iw;
          if (document.body) {
            for (const el of document.body.querySelectorAll('*')) {
              const r = el.getBoundingClientRect();
              // Only layout-sized boxes (ignores carousels, inputs, badges).
              if (r.width < iw * 0.8) continue;
              if (r.right <= iw + 2 && r.left >= -2) continue;
              // Fixed boxes do not take part in the layout width.
              if (getComputedStyle(el).position === 'fixed') continue;
              // Content in a horizontally scrollable area is meant to scroll.
              let scrollable = false;
              for (let p = el.parentElement; p; p = p.parentElement) {
                const ox = getComputedStyle(p).overflowX;
                if (ox === 'auto' || ox === 'scroll') { scrollable = true; break; }
              }
              if (scrollable) continue;
              if (r.left < left) left = r.left;
              if (r.right > right) right = r.right;
            }
            content = Math.max(content, right - left);
            for (const el of document.body.querySelectorAll('*')) {
              if (el.scrollWidth <= el.clientWidth + 2) continue;
              const s = getComputedStyle(el);
              if (s.overflowX !== 'hidden' && s.overflowX !== 'clip' &&
                  s.overflowX !== 'auto' && s.overflowX !== 'scroll') continue;
              // Only layout-sized containers (ignores carousels, inputs, badges).
              if (el.clientWidth < iw * 0.8 || el.clientHeight < ih * 0.5) continue;
              if (el.scrollWidth > content) content = el.scrollWidth;
            }
          }
          return { iw, sw: content };
        })()`,
        true
      )) as { iw: number; sw: number }
      if (!metrics?.iw || !metrics.sw) return
      const factor = metrics.sw > metrics.iw + 2 ? metrics.iw / metrics.sw : 1
      wc.setZoomFactor(Math.min(1, Math.max(0.25, Number(factor.toFixed(3)))))
    } catch {
      // Page may have navigated away mid-measure; keep the previous zoom.
    }
  }

  async snapshot(): Promise<PageSnapshot> {
    const page = await this.page()
    const [aria, metrics, text] = await Promise.all([
      page.locator('body').ariaSnapshot({ mode: 'ai' }).catch(() => ''),
      page
        .evaluate(
          // pageYOffset, not scrollY: with a zoomed page Chromium reports
          // scrollY as 0 while the page is in fact scrolled.
          '({ w: innerWidth, h: innerHeight, x: Math.round(pageXOffset), y: Math.round(pageYOffset), maxY: Math.max(0, document.documentElement.scrollHeight - innerHeight) })'
        )
        .catch(() => ({ w: 0, h: 0, x: 0, y: 0, maxY: 0 })),
      page.evaluate('document.body ? document.body.innerText : ""').catch(() => '')
    ])
    const view = metrics as { w: number; h: number; x: number; y: number; maxY: number }
    return {
      url: page.url(),
      title: await page.title(),
      viewport: { w: view.w, h: view.h },
      scroll: { x: view.x, y: view.y, maxY: view.maxY },
      elements: collectElements(parseAriaTree(aria), 250),
      text: String(text).slice(0, 3000)
    }
  }

  async screenshotBase64(): Promise<PageImage> {
    let image = await this.view.webContents.capturePage()
    const { width } = image.getSize()
    if (width > 1280) image = image.resize({ width: 1280 })
    const size = image.getSize()
    const viewport = await this.view.webContents
      .executeJavaScript('({ w: innerWidth, h: innerHeight })')
      .catch(() => ({ w: size.width, h: size.height }))
    // Remember the mapping: the agent reads positions off this image, the
    // pointer has to land on the page.
    this.lastShot = {
      imageWidth: size.width,
      imageHeight: size.height,
      cssWidth: viewport.w,
      cssHeight: viewport.h
    }
    return {
      data: image.toJPEG(75).toString('base64'),
      width: size.width,
      height: size.height,
      viewportWidth: viewport.w,
      viewportHeight: viewport.h
    }
  }

  /** Recent console output and failed requests of the embedded page. */
  getLogs(): string[] {
    return this.logs
  }

  clearLogs(): void {
    this.logs = []
  }

  private async page(): Promise<Page> {
    const page = await this.pw.viewPage(this.view.webContents.getURL())
    // Make the page look like a real Chrome before anything reads it.
    await applyChromeFingerprint(page).catch(() => undefined)
    if (!this.logsAttached) {
      this.logsAttached = true
      page.on('console', (message) => {
        this.pushLog(`console.${message.type()}: ${message.text()}`.slice(0, 500))
      })
      page.on('requestfailed', (request) => {
        const failure = request.failure()?.errorText ?? 'failed'
        this.pushLog(`request failed: ${request.method()} ${request.url()} (${failure})`.slice(0, 500))
      })
      page.on('pageerror', (error) => {
        this.pushLog(`page error: ${error.message}`.slice(0, 500))
      })
    }
    return page
  }

  private pushLog(line: string): void {
    this.logs.push(line)
    if (this.logs.length > 100) this.logs.shift()
  }

  /** Resolve a target element: by snapshot ref, or semantically via role/name/text. */
  private async locator(target: ElementTarget): Promise<Locator> {
    const page = await this.page()
    if (target.ref) {
      if (!/^[a-z0-9]+$/i.test(target.ref)) throw new Error(`ref 格式无效: ${target.ref}`)
      return page.locator(`aria-ref=${target.ref}`)
    }
    if (target.role) {
      const role = target.role as Parameters<Page['getByRole']>[0]
      return target.name ? page.getByRole(role, { name: target.name }) : page.getByRole(role)
    }
    if (target.text) return page.getByText(target.text)
    throw new Error('需要提供 ref，或 role/name/text 之一')
  }

  /**
   * Narrow a locator down to exactly one element. A text or role lookup that
   * hits several elements is an error rather than a silent "take the first":
   * the caller gets the candidate list and can retry with a ref or nth.
   */
  private async resolve(target: ElementTarget): Promise<Locator> {
    const locator = await this.locator(target)
    const count = await locator.count()
    if (count === 0) {
      if (target.ref) {
        throw new Error(`元素 ref=${target.ref} 已失效（页面内容已变化），请重新调用 browser_snapshot 获取新的 ref`)
      }
      throw new Error('元素不存在或页面已刷新，请先调用 browser_snapshot 获取最新元素')
    }
    if (count > 1) {
      if (target.nth === undefined) {
        throw new Error(
          `匹配到 ${count} 个元素，无法确定是哪一个。请改用 browser_snapshot 返回的 ref，` +
            `或加 nth 参数（第 1-${count} 个）。\n${await this.describeMatches(locator, count)}`
        )
      }
      if (target.nth < 1 || target.nth > count) {
        throw new Error(`nth=${target.nth} 超出范围，实际只匹配到 ${count} 个元素`)
      }
      return locator.nth(target.nth - 1)
    }
    return locator
  }

  /** Compact list of the ambiguous matches so the caller can pick one. */
  private async describeMatches(locator: Locator, count: number): Promise<string> {
    const page = await this.page()
    const height = (await page.evaluate('window.innerHeight').catch(() => 0)) as number
    const scanned = Math.min(count, 40)
    const items: { index: number; text: string; x: number; y: number }[] = []
    for (let i = 0; i < scanned; i++) {
      const one = locator.nth(i)
      const text = (await one.innerText().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 40)
      const box = await one.boundingBox().catch(() => null)
      items.push({ index: i + 1, text, x: Math.round(box?.x ?? 0), y: Math.round(box?.y ?? 0) })
    }
    // On-screen matches are the ones the caller can actually aim at, so list them first.
    const onScreen = (item: { y: number }): boolean => item.y >= 0 && item.y <= height
    items.sort((a, b) => Number(onScreen(b)) - Number(onScreen(a)) || a.y - b.y)
    const lines = items.slice(0, 8).map((item) => {
      const where = onScreen(item) ? ` 位置(${item.x}, ${item.y})` : item.y < 0 ? ' 在视口上方' : ' 在视口下方'
      return `  第 ${item.index} 个: "${item.text}"${where}`
    })
    if (count > items.length) lines.push(`  ... 共 ${count} 个`)
    return lines.join('\n')
  }

  async clickElement(target: ElementTarget): Promise<void> {
    const locator = await this.resolve(target)
    if (await locator.isDisabled().catch(() => false)) {
      throw new Error('该元素不可点击')
    }
    await humanClick(await this.page(), locator)
    await humanPause()
    await this.waitForIdle(5_000)
  }

  /**
   * Resolve a drag endpoint to a position on the page. An element is addressed
   * like any other target; a bare point is given in screenshot pixels and
   * mapped onto the page through the size of the last screenshot.
   */
  private async dragPoint(page: Page, point: DragPoint): Promise<{ x: number; y: number }> {
    if (point.ref || point.role || point.name || point.text) {
      const locator = await this.resolve(point)
      await scrollIntoView(page, locator)
      const box = await locator.boundingBox().catch(() => null)
      if (!box) throw new Error('元素不在可视区域，无法拖拽')
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    if (point.imageX === undefined || point.imageY === undefined) {
      throw new Error('拖拽端点需要提供元素（ref/role/name/text）或截图坐标（imageX/imageY）')
    }
    const shot = this.lastShot
    if (!shot) throw new Error('还没有截图，请先调用 browser_screenshot 确认坐标')
    return {
      x: point.imageX * (shot.cssWidth / shot.imageWidth),
      y: point.imageY * (shot.cssHeight / shot.imageHeight)
    }
  }

  /** Press on one point, drag to another and release there. */
  async dragElement(
    from: DragPoint,
    to: DragPoint,
    steps?: number
  ): Promise<{ from: { x: number; y: number }; to: { x: number; y: number } }> {
    const page = await this.page()
    const start = await this.dragPoint(page, from)
    const end = await this.dragPoint(page, to)
    await humanDrag(page, start, end, steps)
    await humanPause()
    await this.waitForIdle(5_000)
    return { from: start, to: end }
  }

  async typeIntoElement(target: ElementTarget, text: string, submit: boolean): Promise<void> {
    const locator = await this.resolve(target)
    const tag = await locator.evaluate((el) => el.tagName)
    if (tag === 'SELECT') {
      const selected = await locator
        .selectOption({ label: text })
        .then(() => true)
        .catch(async () =>
          locator
            .selectOption({ value: text })
            .then(() => true)
            .catch(() => false)
        )
      if (!selected) throw new Error('下拉框中没有匹配的选项，请先 snapshot 查看可选项')
      await humanPause()
    } else {
      await humanType(await this.page(), locator, text)
    }
    if (submit) {
      await locator.press('Enter', { timeout: 10_000, delay: keyHold() })
      await humanPause()
      await this.waitForIdle(5_000)
    }
  }

  async pressKey(key: string): Promise<void> {
    await humanPressKey(await this.page(), key)
  }

  async scrollPage(direction: 'up' | 'down', amount = 700): Promise<void> {
    await humanScroll(await this.page(), direction, amount)
    await humanPause()
  }

  async readText(selector?: string): Promise<string> {
    const page = await this.page()
    if (!selector) {
      const text = (await page.evaluate('document.body ? document.body.innerText : ""')) as string
      return text.slice(0, 8000)
    }
    const locator = page.locator(selector).first()
    if ((await locator.count()) === 0) {
      throw new Error(`未找到选择器匹配的元素: ${selector}`)
    }
    const text = await locator.innerText()
    return text.slice(0, 8000)
  }

  async waitForText(text: string, timeoutMs = 15_000): Promise<boolean> {
    const page = await this.page()
    try {
      await page.waitForFunction(
        `document.body ? document.body.innerText.includes(${JSON.stringify(text)}) : false`,
        undefined,
        { timeout: timeoutMs }
      )
      return true
    } catch {
      return false
    }
  }
}

export function normalizeUrl(input: string): string {
  const trimmed = input.trim()
  if (!trimmed) throw new Error('URL 不能为空')
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) return trimmed
  if (trimmed.startsWith('about:')) return trimmed
  return `https://${trimmed}`
}

/** Render a page snapshot into the compact text form the model reads. */
export function formatSnapshot(snapshot: PageSnapshot): string {
  const lines: string[] = []
  lines.push(`URL: ${snapshot.url}`)
  lines.push(`标题: ${snapshot.title}`)
  lines.push(`视口: ${snapshot.viewport.w}x${snapshot.viewport.h}  滚动: ${snapshot.scroll.y}/${snapshot.scroll.maxY}`)
  lines.push('')
  lines.push('可交互元素（ref 是唯一编号，点击/输入时用它寻址）:')
  if (snapshot.elements.length === 0) {
    lines.push('(无可交互元素)')
  } else {
    for (const el of snapshot.elements) {
      const parts = [`[${el.ref}]`, el.role]
      if (el.name) parts.push(`"${el.name}"`)
      if (el.ctx) parts.push(`前面: ${el.ctx}`)
      lines.push(parts.join(' '))
    }
  }
  lines.push('')
  lines.push('页面文本(截断):')
  lines.push(snapshot.text || '(空)')
  return lines.join('\n')
}
