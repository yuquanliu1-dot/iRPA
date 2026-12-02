import { useEffect, useRef, useState } from 'react'
import { History, Plus, Trash2 } from 'lucide-react'
import type { SessionSummary } from '../../../shared/types'
import Button from './ui/Button'

function relativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  return new Date(timestamp).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

export default function SessionMenu({
  sessions,
  activeId,
  disabled,
  onNew,
  onSwitch,
  onDelete
}: {
  sessions: SessionSummary[]
  activeId: string
  disabled?: boolean
  onNew: () => void
  onSwitch: (id: string) => void
  onDelete: (id: string) => void
}) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent): void => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  return (
    <div ref={containerRef}>
      <Button
        variant="ghost"
        size="icon"
        title="会话历史"
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <History size={14} />
      </Button>
      {open && (
        <div className="fade-up absolute right-3 top-11 z-40 w-[290px] overflow-hidden rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--popover)] shadow-[var(--shadow-2xl)]">
          <div className="hairline-bottom px-2 py-1.5">
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start"
              onClick={() => {
                onNew()
                setOpen(false)
              }}
            >
              <Plus size={13} />
              新对话
            </Button>
          </div>
          <div className="max-h-[320px] overflow-y-auto p-1">
            {sessions.length === 0 && (
              <p className="px-2 py-3 text-[12px] text-[var(--muted-foreground)]">暂无历史会话</p>
            )}
            {sessions.map((session) => (
              <div
                key={session.id}
                className={
                  session.id === activeId
                    ? 'flex items-center gap-1 rounded-[var(--radius-md)] bg-[var(--primary-soft)] pr-1'
                    : 'flex items-center gap-1 rounded-[var(--radius-md)] pr-1 hover:bg-[var(--muted)]'
                }
              >
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
                  onClick={() => {
                    onSwitch(session.id)
                    setOpen(false)
                  }}
                >
                  <span className="min-w-0 flex-1 truncate text-[12px]">{session.title}</span>
                  <span className="shrink-0 text-[10px] text-[var(--muted-foreground)]">
                    {relativeTime(session.updatedAt)}
                  </span>
                </button>
                <button
                  type="button"
                  title="删除会话"
                  className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted-foreground)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)]"
                  onClick={() => onDelete(session.id)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
