import { Moon, PanelLeftClose, Settings2, Sparkles, Sun } from 'lucide-react'
import type { LlmConfigView } from '../../../shared/types'
import { PROVIDER_INFO } from '../../../shared/types'
import { useChat } from '../hooks/useChat'
import type { Theme } from '../hooks/useTheme'
import Button from './ui/Button'
import Composer from './Composer'
import MessageList from './MessageList'
import SessionMenu from './SessionMenu'

export default function ChatPanel({
  config,
  theme,
  onToggleTheme,
  onOpenSettings,
  onHide
}: {
  config: LlmConfigView | null
  theme: Theme
  onToggleTheme: () => void
  onOpenSettings: () => void
  onHide: () => void
}) {
  const {
    items,
    running,
    sessions,
    activeSessionId,
    commands,
    submit,
    stop,
    newSession,
    switchSession,
    deleteSession
  } = useChat()

  const activeChannel =
    config?.channels.find((channel) => channel.id === config.defaultChannelId) ?? config?.channels[0]
  const configured = !!activeChannel?.hasApiKey

  return (
    <div className="flex h-full min-w-0 flex-col bg-[var(--background)]">
      <header className="hairline-bottom relative flex h-12 shrink-0 items-center gap-2.5 px-4">
        <div
          className="flex h-7 w-7 items-center justify-center rounded-[var(--radius-md)] text-white"
          style={{ background: 'var(--brand-gradient)' }}
        >
          <Sparkles size={14} />
        </div>
        <div className="min-w-0">
          <div className="text-[13px] font-semibold leading-tight">iRPA</div>
          <div className="text-[10px] leading-tight text-[var(--muted-foreground)]">网页自动化助手</div>
        </div>
        {activeChannel && (
          <span
            className="ml-1 hidden min-w-0 items-center truncate rounded-full px-2 py-0.5 text-[10px] lg:inline-flex"
            style={{ background: 'var(--muted)', color: 'var(--muted-foreground)' }}
            title={`${PROVIDER_INFO[activeChannel.provider].label} · ${activeChannel.model}`}
          >
            <span className="max-w-[120px] truncate">{activeChannel.model}</span>
          </span>
        )}
        <div className="ml-auto flex items-center gap-0.5">
          <SessionMenu
            sessions={sessions}
            activeId={activeSessionId}
            disabled={running}
            onNew={() => void newSession()}
            onSwitch={(id) => void switchSession(id)}
            onDelete={(id) => void deleteSession(id)}
          />
          <Button variant="ghost" size="icon" title={theme === 'dark' ? '切换浅色' : '切换深色'} onClick={onToggleTheme}>
            {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </Button>
          <Button variant="ghost" size="icon" title="设置" onClick={onOpenSettings}>
            <Settings2 size={14} />
          </Button>
          <Button variant="ghost" size="icon" title="隐藏对话框" onClick={onHide}>
            <PanelLeftClose size={14} />
          </Button>
        </div>
      </header>
      <MessageList items={items} running={running} onSend={submit} />
      <Composer
        running={running}
        configured={configured}
        commands={commands}
        onSubmit={submit}
        onStop={stop}
        onOpenSettings={onOpenSettings}
      />
    </div>
  )
}
