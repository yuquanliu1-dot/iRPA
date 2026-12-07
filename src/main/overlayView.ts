import { BrowserWindow } from 'electron'
import type { HumanEvent } from './human'

/**
 * A transparent window stacked on top of the embedded browser, showing what
 * the agent is doing: where the pointer goes, where it clicks, what it types.
 *
 * It lives outside the page on purpose. A canvas injected into the page would
 * be visible to the site (a full-viewport element and a global the site can
 * read), and it would also end up in the pictures the agent takes. Here the
 * page stays untouched and the screenshots stay clean.
 *
 * A view cannot ignore mouse events, but a window can, so the overlay is a
 * child window of the main one: clicks pass straight through to the page.
 */
export class OverlayView {
  private win: BrowserWindow | null = null
  private enabled = false
  private rect = { x: 0, y: 0, width: 0, height: 0 }

  constructor(private readonly parent: BrowserWindow) {
    const win = new BrowserWindow({
      parent,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      focusable: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false
      }
    })
    this.win = win
    // The mouse belongs to the page below; the overlay only draws.
    win.setIgnoreMouseEvents(true, { forward: true })
    void win.webContents
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`)
      .catch(() => undefined)

    // It is a separate window, so it has to follow the main one.
    const follow = (): void => this.place()
    parent.on('move', follow)
    parent.on('resize', follow)
    parent.on('maximize', follow)
    parent.on('unmaximize', follow)
    parent.on('enter-full-screen', follow)
    parent.on('leave-full-screen', follow)
    parent.on('closed', () => {
      this.win = null
      if (!win.isDestroyed()) win.destroy()
    })
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    const win = this.win
    if (!win || win.isDestroyed()) return
    if (enabled) {
      this.place()
      win.showInactive()
    } else {
      win.hide()
    }
  }

  /** Keep the overlay exactly on top of the page it belongs to. */
  setBounds(rect: { x: number; y: number; width: number; height: number }): void {
    this.rect = rect
    if (this.enabled) this.place()
  }

  /** The page talks in CSS pixels, the overlay in screen pixels. */
  push(event: HumanEvent, zoom: number): void {
    const win = this.win
    if (!this.enabled || !win || win.isDestroyed() || win.webContents.isDestroyed()) return
    const scaled =
      event.kind === 'path'
        ? { ...event, points: event.points.map((point) => ({ x: point.x * zoom, y: point.y * zoom })) }
        : event.kind === 'click'
          ? { ...event, x: event.x * zoom, y: event.y * zoom }
          : event.kind === 'key'
            ? { ...event, x: event.x * zoom, y: event.y * zoom }
            : event
    void win.webContents
      .executeJavaScript(`window.__irpaOverlay && window.__irpaOverlay.push(${JSON.stringify(scaled)})`)
      .catch(() => undefined)
  }

  /** Page bounds are relative to the window content; the window needs screen coords. */
  private place(): void {
    const win = this.win
    if (!win || win.isDestroyed() || this.parent.isDestroyed()) return
    const content = this.parent.getContentBounds()
    win.setBounds({
      x: content.x + this.rect.x,
      y: content.y + this.rect.y,
      width: Math.max(1, this.rect.width),
      height: Math.max(1, this.rect.height)
    })
  }
}

const PAGE = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <style>
      html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
      canvas { position: fixed; left: 0; top: 0; pointer-events: none; }
    </style>
  </head>
  <body>
    <canvas id="stage"></canvas>
    <script>
      const canvas = document.getElementById('stage')
      const ctx = canvas.getContext('2d')
      const TRAIL = 1600
      const RIPPLE = 700
      const BURST = 1200
      const TYPED = 1800
      const SPEED = 1400
      const S = {
        cursor: { x: 0, y: 0 },
        queue: [],
        trail: [],
        ripples: [],
        bursts: [],
        typed: '',
        typedAt: 0,
        raf: 0,
        last: 0
      }

      function resize() {
        const dpr = window.devicePixelRatio || 1
        canvas.width = Math.max(1, Math.round(window.innerWidth * dpr))
        canvas.height = Math.max(1, Math.round(window.innerHeight * dpr))
        canvas.style.width = window.innerWidth + 'px'
        canvas.style.height = window.innerHeight + 'px'
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      }
      window.addEventListener('resize', resize)
      resize()

      function chip(text, x, y) {
        ctx.font = '600 12px -apple-system, system-ui, sans-serif'
        const width = ctx.measureText(text).width + 16
        const height = 24
        const left = Math.min(Math.max(4, x), window.innerWidth - width - 4)
        const top = Math.min(Math.max(4, y), window.innerHeight - height - 4)
        ctx.fillStyle = 'rgba(15, 23, 42, 0.92)'
        ctx.beginPath()
        if (ctx.roundRect) ctx.roundRect(left, top, width, height, 7)
        else ctx.rect(left, top, width, height)
        ctx.fill()
        ctx.fillStyle = '#f8fafc'
        ctx.textBaseline = 'middle'
        ctx.fillText(text, left + 8, top + height / 2)
      }

      function draw(now) {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
        while (S.trail.length && now - S.trail[0].t > TRAIL) S.trail.shift()
        while (S.ripples.length && now - S.ripples[0].t > RIPPLE) S.ripples.shift()
        while (S.bursts.length && now - S.bursts[0].t > BURST) S.bursts.shift()

        ctx.lineWidth = 2.5
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        for (let i = 1; i < S.trail.length; i++) {
          const from = S.trail[i - 1]
          const to = S.trail[i]
          const age = (now - to.t) / TRAIL
          if (age >= 1) continue
          ctx.strokeStyle = 'rgba(56, 189, 248, ' + (0.85 * (1 - age)).toFixed(3) + ')'
          ctx.beginPath()
          ctx.moveTo(from.x, from.y)
          ctx.lineTo(to.x, to.y)
          ctx.stroke()
        }
        for (const ripple of S.ripples) {
          const p = (now - ripple.t) / RIPPLE
          ctx.strokeStyle = 'rgba(250, 204, 21, ' + (0.95 * (1 - p)).toFixed(3) + ')'
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(ripple.x, ripple.y, 4 + p * 24, 0, Math.PI * 2)
          ctx.stroke()
        }
        for (const burst of S.bursts) {
          ctx.globalAlpha = 1 - (now - burst.t) / BURST
          chip(burst.label, burst.x, burst.y)
        }
        ctx.globalAlpha = 1

        ctx.fillStyle = 'rgba(56, 189, 248, 0.95)'
        ctx.beginPath()
        ctx.arc(S.cursor.x, S.cursor.y, 5, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)'
        ctx.lineWidth = 1.5
        ctx.beginPath()
        ctx.arc(S.cursor.x, S.cursor.y, 8.5, 0, Math.PI * 2)
        ctx.stroke()

        if (S.typed && now - S.typedAt < TYPED) {
          ctx.globalAlpha = Math.min(1, (TYPED - (now - S.typedAt)) / 400)
          const text = S.typed.length > 20 ? '…' + S.typed.slice(-20) : S.typed
          chip(text, S.cursor.x + 14, S.cursor.y + 18)
          ctx.globalAlpha = 1
        }
      }

      function tick(now) {
        S.raf = 0
        const dt = Math.min(0.05, (now - S.last) / 1000)
        S.last = now
        let budget = SPEED * dt
        while (S.queue.length && budget > 0) {
          const next = S.queue[0]
          const dx = next.x - S.cursor.x
          const dy = next.y - S.cursor.y
          const distance = Math.hypot(dx, dy)
          if (distance <= budget || distance < 0.5) {
            S.cursor.x = next.x
            S.cursor.y = next.y
            S.trail.push({ x: next.x, y: next.y, t: now })
            S.queue.shift()
            budget -= distance
          } else {
            S.cursor.x += (dx / distance) * budget
            S.cursor.y += (dy / distance) * budget
            S.trail.push({ x: S.cursor.x, y: S.cursor.y, t: now })
            budget = 0
          }
        }
        draw(now)
        const busy =
          S.queue.length > 0 ||
          S.trail.length > 0 ||
          S.ripples.length > 0 ||
          S.bursts.length > 0 ||
          (S.typed !== '' && now - S.typedAt < TYPED)
        if (busy) S.raf = requestAnimationFrame(tick)
        else {
          S.typed = ''
          ctx.clearRect(0, 0, window.innerWidth, window.innerHeight)
        }
      }

      window.__irpaOverlay = {
        push: (event) => {
          const now = performance.now()
          if (event.kind === 'path') {
            for (const point of event.points) S.queue.push({ x: point.x, y: point.y })
          } else if (event.kind === 'click') {
            S.ripples.push({ x: event.x, y: event.y, t: now })
          } else if (event.kind === 'type') {
            S.typed += event.text
            S.typedAt = now
          } else if (event.kind === 'key') {
            S.bursts.push({ label: event.label, x: event.x, y: event.y, t: now })
          }
          if (!S.raf) {
            S.last = now
            S.raf = requestAnimationFrame(tick)
          }
        }
      }
    </script>
  </body>
</html>`
