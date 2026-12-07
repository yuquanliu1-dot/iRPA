import type { Locator, Page } from 'playwright-core'

// Human-like pointer and keyboard behaviour.
//
// Playwright's own click()/fill() teleport the pointer and paste text in one
// go, which is a machine signature on sites that watch input timing. These
// helpers move the pointer along a curved path, press with a real press-and-
// release gap, type character by character with human pauses, and scroll with
// wheel events instead of jumping the scroll position.

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const rand = (min: number, max: number): number => min + Math.random() * (max - min)

/** What an action looks like, for the overlay that draws it. */
export type HumanEvent =
  | { kind: 'path'; points: { x: number; y: number }[] }
  | { kind: 'click'; x: number; y: number }
  | { kind: 'type'; text: string }
  | { kind: 'key'; label: string; x: number; y: number }

const listeners = new Set<(event: HumanEvent) => void>()

/** Watch every pointer and keyboard action, so it can be shown on screen. */
export function onHumanEvent(listener: (event: HumanEvent) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function emit(event: HumanEvent): void {
  for (const listener of listeners) {
    try {
      listener(event)
    } catch {
      // A broken listener must not break the action it is watching.
    }
  }
}

/** Playwright does not expose the pointer position, so track it ourselves. */
let pointer = { x: 0, y: 0 }

const viewportHeight = async (page: Page): Promise<number> =>
  (await page.evaluate('innerHeight').catch(() => 800)) as number

/** Move the pointer along a bowed path, the way a hand does. */
export async function glideTo(page: Page, x: number, y: number): Promise<void> {
  const steps = 12 + Math.floor(Math.random() * 10)
  const dx = x - pointer.x
  const dy = y - pointer.y
  const distance = Math.hypot(dx, dy)
  // Control point pushed sideways, so the pointer curves instead of running
  // straight down a line.
  const bow = Math.min(140, distance * 0.3) * (Math.random() < 0.5 ? -1 : 1)
  const cx = pointer.x + dx / 2 - (dy / (distance || 1)) * bow
  const cy = pointer.y + dy / 2 + (dx / (distance || 1)) * bow
  const path: { x: number; y: number }[] = []
  for (let i = 1; i <= steps; i++) {
    const t = i / steps
    const eased = t * t * (3 - 2 * t)
    const px = (1 - eased) ** 2 * pointer.x + 2 * (1 - eased) * eased * cx + eased ** 2 * x
    const py = (1 - eased) ** 2 * pointer.y + 2 * (1 - eased) * eased * cy + eased ** 2 * y
    const jitterX = px + rand(-1.2, 1.2)
    const jitterY = py + rand(-1.2, 1.2)
    await page.mouse.move(jitterX, jitterY)
    path.push({ x: jitterX, y: jitterY })
    await sleep(rand(6, 22))
  }
  pointer = { x, y }
  emit({ kind: 'path', points: path })
}

/** Put the pointer over the page content, so wheel events reach it. */
async function hoverContent(page: Page): Promise<void> {
  const height = await viewportHeight(page)
  const width = (await page.evaluate('innerWidth').catch(() => 1200)) as number
  await glideTo(page, width / 2 + rand(-40, 40), height / 2 + rand(-40, 40))
}

/**
 * Wheel the page until the element is on screen, like a user scrolling to it.
 * The element's top edge is what the eye aims at - an element taller than the
 * viewport never fits whole, so the bottom edge is not a usable target.
 */
export async function scrollIntoView(page: Page, locator: Locator): Promise<void> {
  const height = await viewportHeight(page)
  for (let attempt = 0; attempt < 12; attempt++) {
    const box = await locator.boundingBox().catch(() => null)
    if (!box) return
    if (box.y >= 0 && box.y <= height * 0.6) return
    await hoverContent(page)
    // Scrolling by d moves the element by -d; aim for the upper third.
    const delta = box.y - height * 0.25
    await page.mouse.wheel(0, Math.max(-500, Math.min(500, delta)))
    await sleep(rand(120, 280))
  }
}

/** Click an element the way a person does: move, pause, press, release. */
export async function humanClick(page: Page, locator: Locator): Promise<void> {
  await scrollIntoView(page, locator)
  const height = await viewportHeight(page)
  const box = await locator.boundingBox()
  if (!box) throw new Error('元素不在可视区域，无法点击')
  // Click a point that is actually on screen: for a tall element that is its
  // visible part, not its centre.
  const top = Math.max(box.y, 0)
  const bottom = Math.min(box.y + box.height, height)
  if (bottom - top < 2) throw new Error('元素不在可视区域，无法点击')
  const tx = box.x + box.width / 2 + rand(-0.3, 0.3) * Math.min(box.width, 40)
  const ty = (top + bottom) / 2 + rand(-0.3, 0.3) * Math.min(bottom - top, 20)
  await glideTo(page, tx, ty)
  await sleep(rand(90, 240))
  await page.mouse.down()
  await sleep(rand(45, 130))
  await page.mouse.up()
  emit({ kind: 'click', x: tx, y: ty })
}

/**
 * Press on a point, drag to another point and release, the way a hand moves a
 * slider: slow start, fast middle, a bow to the path, a touch past the target
 * and a settle back onto it.
 */
export async function humanDrag(
  page: Page,
  from: { x: number; y: number },
  to: { x: number; y: number },
  steps?: number
): Promise<void> {
  await glideTo(page, from.x, from.y)
  await sleep(rand(80, 220))
  await page.mouse.down()
  await sleep(rand(60, 150))

  const distance = Math.hypot(to.x - from.x, to.y - from.y)
  const total = steps ?? Math.max(14, Math.min(45, Math.round(distance / 10)))
  // A hand does not travel in a straight line.
  const bow = Math.min(28, distance * 0.08) * (Math.random() < 0.5 ? -1 : 1)
  const overshoot = rand(0, 0.03) * distance
  const direction = Math.sign(to.x - from.x)

  for (let i = 1; i <= total; i++) {
    const t = i / total
    const eased = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2
    const px = from.x + (to.x - from.x) * eased + bow * Math.sin(Math.PI * t)
    const py = from.y + (to.y - from.y) * eased + rand(-1.6, 1.6)
    await page.mouse.move(px, py)
    await sleep(rand(8, 26))
  }
  if (overshoot > 1 && direction !== 0) {
    await page.mouse.move(to.x + direction * overshoot, to.y + rand(-1, 1))
    await sleep(rand(40, 90))
  }
  await page.mouse.move(to.x, to.y)
  await sleep(rand(60, 150))
  await page.mouse.up()
  pointer = { x: to.x, y: to.y }
}

/**
 * How long a finger keeps a key down. Playwright's delay option is the gap
 * between keydown and keyup, which is exactly this.
 */
export const keyHold = (): number => rand(35, 95)

/**
 * The pause between two keystrokes. Most gaps are short; a real typist
 * breaks now and then to think, and hesitates a little longer after a word.
 */
function nextGap(char: string): number {
  if (/[.,!?;:]/.test(char)) return rand(150, 320)
  if (char === ' ') return rand(90, 200)
  if (Math.random() < 0.12) return rand(190, 430)
  return rand(45, 130)
}

/** Type into a field character by character, with human pauses. */
export async function humanType(page: Page, locator: Locator, text: string): Promise<void> {
  await humanClick(page, locator)
  await sleep(rand(250, 650))
  for (const char of text) {
    // Each character is a real keydown/keyup pair with a hold in between.
    await locator.pressSequentially(char, { delay: keyHold() })
    emit({ kind: 'type', text: char })
    await sleep(nextGap(char))
  }
}

/** Press a key the way a person does: reach for it, hold it, let go. */
export async function humanPressKey(page: Page, key: string): Promise<void> {
  await sleep(rand(70, 240))
  await page.keyboard.press(key, { delay: keyHold() })
  const label = NAMES[key] ?? key
  emit({ kind: 'key', label, x: pointer.x, y: pointer.y })
  await sleep(rand(60, 200))
}

/** How a key is shown on screen when it has no printable character. */
const NAMES: Record<string, string> = {
  Enter: '⏎ Enter',
  Backspace: '⌫ Backspace',
  Tab: '⇥ Tab',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Delete: '⌦ Delete',
  PageDown: 'PageDown',
  PageUp: 'PageUp',
  Home: 'Home',
  End: 'End'
}

/** Scroll with wheel events in steps, the way a person scrolls a page. */
export async function humanScroll(page: Page, direction: 'up' | 'down', amount: number): Promise<void> {
  await hoverContent(page)
  const step = 120
  const steps = Math.max(1, Math.round(amount / step))
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, direction === 'down' ? step : -step)
    await sleep(rand(70, 190))
  }
}

/** A short pause between actions, so the run does not look machine-paced. */
export const humanPause = async (): Promise<void> => {
  await sleep(rand(350, 900))
}
