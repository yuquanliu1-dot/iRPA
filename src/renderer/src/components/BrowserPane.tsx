import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Loader2, Maximize2, RotateCw, Volume2, VolumeX } from 'lucide-react'
import type { BrowserState } from '../../../shared/types'
import Button from './ui/Button'

const EMPTY_STATE: BrowserState = {
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  muted: false
}

export default function BrowserPane({ visible }: { visible: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<BrowserState>(EMPTY_STATE)
  const [urlInput, setUrlInput] = useState('')
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')

  const updateBounds = useCallback(() => {
    const el = hostRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    window.irpa.browser.setBounds({
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    })
  }, [])

  useLayoutEffect(() => {
    const el = hostRef.current
    if (!el) return
    const observer = new ResizeObserver(updateBounds)
    observer.observe(el)
    window.addEventListener('resize', updateBounds)
    updateBounds()
    const unsubscribe = window.irpa.browser.onState(setState)
    void window.irpa.browser.getState().then(setState)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', updateBounds)
      unsubscribe()
    }
  }, [updateBounds])

  useEffect(() => {
    window.irpa.browser.setVisible(visible)
    if (visible) requestAnimationFrame(updateBounds)
  }, [visible, updateBounds])

  useEffect(() => {
    if (!editing) setUrlInput(state.url === 'about:blank' ? '' : state.url)
  }, [state.url, editing])

  const run = async (action: () => Promise<BrowserState>): Promise<void> => {
    try {
      setError('')
      setState(await action())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const navigate = (): void => {
    const value = urlInput.trim()
    if (!value) return
    void run(() => window.irpa.browser.navigate(value))
  }

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[var(--background)]">
      <div className="hairline-bottom flex h-10 shrink-0 items-center gap-1 px-2">
        <Button
          variant="ghost"
          size="icon"
          title="后退"
          disabled={!state.canGoBack}
          onClick={() => void run(() => window.irpa.browser.back())}
        >
          <ChevronLeft size={15} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title="前进"
          disabled={!state.canGoForward}
          onClick={() => void run(() => window.irpa.browser.forward())}
        >
          <ChevronRight size={15} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title="刷新"
          onClick={() => void run(() => window.irpa.browser.reload())}
        >
          {state.loading ? (
            <Loader2 size={14} className="animate-spin" />
          ) : (
            <RotateCw size={14} />
          )}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title="适应宽度：缩放页面以完整显示"
          onClick={() => void window.irpa.browser.fitWidth()}
        >
          <Maximize2 size={14} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title={state.muted ? '取消静音' : '静音'}
          onClick={() => window.irpa.browser.setMuted(!state.muted)}
        >
          {state.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </Button>
        <input
          className="input-base input-sm mx-1 flex-1"
          value={urlInput}
          placeholder="输入网址，回车打开"
          spellCheck={false}
          onChange={(event) => setUrlInput(event.target.value)}
          onFocus={() => setEditing(true)}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') navigate()
            if (event.key === 'Escape') {
              setUrlInput(state.url === 'about:blank' ? '' : state.url)
              event.currentTarget.blur()
            }
          }}
        />
      </div>
      {error && (
        <div
          className="hairline-bottom px-3 py-1.5 text-[11px]"
          style={{ color: 'var(--destructive)', background: 'var(--destructive-soft)' }}
        >
          {error}
        </div>
      )}
      <div ref={hostRef} className="relative min-h-0 flex-1" style={{ background: 'var(--background)' }} />
    </div>
  )
}
