import { useEffect, useRef, useState } from 'react'
import { PanelLeftOpen } from 'lucide-react'
import type { LlmConfigView } from '../../shared/types'
import BrowserPane from './components/BrowserPane'
import ChatPanel from './components/ChatPanel'
import SettingsDialog from './components/SettingsDialog'
import Button from './components/ui/Button'
import { useTheme } from './hooks/useTheme'

const MIN_CHAT_WIDTH = 340
const MIN_BROWSER_WIDTH = 520

export default function App() {
  const { theme, toggle } = useTheme()
  const [config, setConfig] = useState<LlmConfigView | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [chatHidden, setChatHidden] = useState(() => localStorage.getItem('irpa-chat-hidden') === '1')
  const [chatWidth, setChatWidth] = useState<number>(() => {
    const stored = Number(localStorage.getItem('irpa-chat-width'))
    return Number.isFinite(stored) && stored >= MIN_CHAT_WIDTH ? stored : 460
  })
  const widthRef = useRef(chatWidth)
  widthRef.current = chatWidth
  const draggingRef = useRef(false)

  useEffect(() => {
    void window.irpa.config.get().then(setConfig)
  }, [])

  useEffect(() => {
    localStorage.setItem('irpa-chat-hidden', chatHidden ? '1' : '0')
  }, [chatHidden])

  useEffect(() => {
    const onMove = (event: MouseEvent): void => {
      if (!draggingRef.current) return
      const max = Math.max(MIN_CHAT_WIDTH, window.innerWidth - MIN_BROWSER_WIDTH)
      setChatWidth(Math.min(Math.max(event.clientX, MIN_CHAT_WIDTH), max))
    }
    const onUp = (): void => {
      if (!draggingRef.current) return
      draggingRef.current = false
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      localStorage.setItem('irpa-chat-width', String(widthRef.current))
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
  }, [])

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[var(--background)] text-[var(--foreground)]">
      {/* Kept mounted while hidden: a run that is in progress keeps
          streaming into the transcript and is complete when shown again. */}
      <div
        className={chatHidden ? 'hidden' : 'h-full shrink-0'}
        style={{ width: chatWidth }}
      >
        <ChatPanel
          config={config}
          theme={theme}
          onToggleTheme={toggle}
          onOpenSettings={() => setSettingsOpen(true)}
          onHide={() => setChatHidden(true)}
        />
      </div>
      {chatHidden ? (
        <div className="flex h-full w-9 shrink-0 flex-col items-center border-r border-[var(--border)] py-2">
          <Button variant="ghost" size="icon" title="显示对话框" onClick={() => setChatHidden(false)}>
            <PanelLeftOpen size={15} />
          </Button>
        </div>
      ) : (
        <div
          role="separator"
          aria-orientation="vertical"
          className="w-[5px] shrink-0 cursor-col-resize bg-[var(--border)] transition-colors hover:bg-[var(--primary)]"
          onMouseDown={() => {
            draggingRef.current = true
            document.body.style.cursor = 'col-resize'
            document.body.style.userSelect = 'none'
          }}
        />
      )}
      <BrowserPane visible={!settingsOpen} />
      <SettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={setConfig}
      />
    </div>
  )
}
