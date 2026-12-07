import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  FolderHeart,
  Loader2,
  Maximize2,
  MousePointer2,
  MousePointer2Off,
  PanelLeftClose,
  PanelLeftOpen,
  PanelTop,
  RotateCw,
  Star,
  Volume2,
  VolumeX,
  X
} from 'lucide-react'
import { canonicalUrl, isBookmarkableUrl, type Bookmark, type BrowserState } from '../../../shared/types'
import BookmarkBar from './BookmarkBar'
import BookmarkManager from './BookmarkManager'
import Button from './ui/Button'

const EMPTY_STATE: BrowserState = {
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
  muted: false,
  overlay: false
}

const BAR_VISIBLE_KEY = 'irpa-bookmarks-bar'

/** Drop the IPC wrapper ("Error invoking remote method 'xxx': Error: ..."). */
function errorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  return raw.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
}

export default function BrowserPane({
  visible,
  chatHidden,
  onToggleChat
}: {
  visible: boolean
  chatHidden: boolean
  onToggleChat: () => void
}) {
  const hostRef = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<BrowserState>(EMPTY_STATE)
  const [urlInput, setUrlInput] = useState('')
  const [editing, setEditing] = useState(false)
  const [banner, setBanner] = useState<{ text: string; kind: 'error' | 'ok' } | null>(null)
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([])
  const [managerOpen, setManagerOpen] = useState(false)
  const [barVisible, setBarVisible] = useState(() => localStorage.getItem(BAR_VISIBLE_KEY) !== '0')

  const updateBounds = useCallback(() => {
    const el = hostRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    // A hidden host has no size. Pushing it would clamp the native view to
    // 1x1 and lose the real bounds.
    if (rect.width < 1 || rect.height < 1) return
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

  // The manager page takes the place of the browser, so the native view has
  // to go away while it is open.
  const nativeVisible = visible && !managerOpen

  useLayoutEffect(() => {
    // Bounds first: the main process applies them when the view comes back.
    // A layout effect, so the native view never paints at a stale position.
    if (nativeVisible) updateBounds()
    window.irpa.browser.setVisible(nativeVisible)
  }, [nativeVisible, updateBounds])

  useEffect(() => {
    if (!editing) setUrlInput(state.url === 'about:blank' ? '' : state.url)
  }, [state.url, editing])

  useEffect(() => {
    localStorage.setItem(BAR_VISIBLE_KEY, barVisible ? '1' : '0')
  }, [barVisible])

  useEffect(() => {
    const unsubscribe = window.irpa.bookmarks.onChange(setBookmarks)
    void window.irpa.bookmarks.list().then(setBookmarks)
    return unsubscribe
  }, [])

  useEffect(() => {
    if (banner?.kind !== 'ok') return
    const timer = setTimeout(() => setBanner(null), 2500)
    return () => clearTimeout(timer)
  }, [banner])

  const run = async (action: () => Promise<BrowserState>): Promise<void> => {
    try {
      setBanner(null)
      setState(await action())
    } catch (err) {
      setBanner({ text: errorMessage(err), kind: 'error' })
    }
  }

  const navigate = (): void => {
    const value = urlInput.trim()
    if (!value) return
    void run(() => window.irpa.browser.navigate(value))
  }

  const bookmarkable = isBookmarkableUrl(state.url)
  const bookmarked =
    bookmarkable && bookmarks.some((item) => canonicalUrl(item.url) === canonicalUrl(state.url))

  const toggleBookmark = async (): Promise<void> => {
    if (!bookmarkable) return
    try {
      const hit = bookmarks.find((item) => canonicalUrl(item.url) === canonicalUrl(state.url))
      if (hit) {
        setBookmarks(await window.irpa.bookmarks.remove(hit.id))
        setBanner({ text: `已取消收藏：${hit.title}`, kind: 'ok' })
        return
      }
      const list = await window.irpa.bookmarks.add({ url: state.url, title: state.title || undefined })
      setBookmarks(list)
      const added = list[list.length - 1]
      setBanner({ text: `已收藏：${added?.title ?? state.url}`, kind: 'ok' })
    } catch (err) {
      setBanner({ text: errorMessage(err), kind: 'error' })
    }
  }

  const removeBookmark = async (id: string): Promise<void> => {
    try {
      setBookmarks(await window.irpa.bookmarks.remove(id))
    } catch (err) {
      setBanner({ text: errorMessage(err), kind: 'error' })
    }
  }

  const editBookmark = async (
    id: string,
    input: { title: string; url: string }
  ): Promise<void> => {
    try {
      setBookmarks(await window.irpa.bookmarks.edit(id, input))
      setBanner({ text: '已保存修改', kind: 'ok' })
    } catch (err) {
      setBanner({ text: errorMessage(err), kind: 'error' })
      // The manager keeps the row open when the edit is refused.
      throw err
    }
  }

  return (
    <div className="flex h-full min-w-0 flex-1 flex-col bg-[var(--background)]">
      <div className="hairline-bottom flex h-10 shrink-0 items-center gap-1 px-2">
        <Button
          variant="ghost"
          size="icon"
          title={chatHidden ? '显示对话框' : '隐藏对话框'}
          onClick={onToggleChat}
        >
          {chatHidden ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </Button>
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
        <Button
          variant="ghost"
          size="icon"
          title={state.overlay ? '隐藏鼠标与键盘操作' : '显示鼠标与键盘操作'}
          onClick={() => window.irpa.browser.setOverlay(!state.overlay)}
        >
          {state.overlay ? (
            <MousePointer2 size={14} className="text-[var(--primary)]" />
          ) : (
            <MousePointer2Off size={14} />
          )}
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
        <Button
          variant="ghost"
          size="icon"
          title={bookmarked ? '取消收藏' : '收藏此页'}
          disabled={!bookmarkable}
          onClick={() => void toggleBookmark()}
        >
          <Star
            size={15}
            className={bookmarked ? 'fill-[var(--primary)] text-[var(--primary)]' : undefined}
          />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title={barVisible ? '隐藏书签栏' : '显示书签栏'}
          onClick={() => setBarVisible((value) => !value)}
        >
          <PanelTop size={15} className={barVisible ? 'text-[var(--primary)]' : undefined} />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          title="收藏夹管理"
          onClick={() => setManagerOpen((value) => !value)}
        >
          <FolderHeart size={15} className={managerOpen ? 'text-[var(--primary)]' : undefined} />
        </Button>
      </div>
      {barVisible && (
        <BookmarkBar
          bookmarks={bookmarks}
          onNavigate={(url) => void run(() => window.irpa.browser.navigate(url))}
          onRemove={(id) => void removeBookmark(id)}
        />
      )}
      {banner && (
        <div
          className="hairline-bottom flex items-start gap-2 px-3 py-1.5 text-[11px]"
          style={{
            color: banner.kind === 'error' ? 'var(--destructive)' : 'var(--success)',
            background: banner.kind === 'error' ? 'var(--destructive-soft)' : 'var(--primary-soft)'
          }}
        >
          <span className="min-w-0 flex-1 break-all">{banner.text}</span>
          <button
            type="button"
            title="关闭"
            className="shrink-0 opacity-70 hover:opacity-100"
            onClick={() => setBanner(null)}
          >
            <X size={12} />
          </button>
        </div>
      )}
      {managerOpen && (
        <BookmarkManager
          bookmarks={bookmarks}
          onNavigate={(url) => {
            setManagerOpen(false)
            void run(() => window.irpa.browser.navigate(url))
          }}
          onEdit={(id, input) => editBookmark(id, input)}
          onRemove={(id) => void removeBookmark(id)}
          onClose={() => setManagerOpen(false)}
        />
      )}
      {/* The host stays mounted: the ResizeObserver is bound to this node, and
          a remount would leave the native view unsized on window resize. */}
      <div
        ref={hostRef}
        data-bookmark-host
        className={managerOpen ? 'hidden' : 'relative min-h-0 flex-1'}
        style={{ background: 'var(--background)' }}
      />
    </div>
  )
}
