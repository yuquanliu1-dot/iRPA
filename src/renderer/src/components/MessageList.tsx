import { useEffect, useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { RefreshCw, Sparkles } from 'lucide-react'
import type { ChatItem } from '../../../shared/types'
import ToolCallCard from './ToolCallCard'

const SUGGESTIONS = [
  '打开百度，搜索 "pi-agent" 并告诉我第一条结果',
  '打开 github.com，搜索 electron-vite 并打开仓库首页',
  '打开 news.ycombinator.com，总结首页前 5 条标题'
]

export default function MessageList({
  items,
  running,
  onSend
}: {
  items: ChatItem[]
  running: boolean
  onSend: (text: string) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTo({ top: el.scrollHeight })
  }, [items])

  const last = items[items.length - 1]
  const showThinking = running && !(last?.kind === 'tool' && last.status === 'running')

  return (
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
      {items.length === 0 ? (
        <div className="fade-up flex h-full flex-col items-center justify-center gap-4 px-2 text-center">
          <div
            className="flex h-12 w-12 items-center justify-center rounded-[var(--radius-xl)] text-white shadow-[var(--shadow-lg)]"
            style={{ background: 'var(--brand-gradient)' }}
          >
            <Sparkles size={22} />
          </div>
          <div>
            <h2 className="text-[15px] font-semibold">让 AI 帮你操作网页</h2>
            <p className="mt-1 text-[12px] leading-5 text-[var(--muted-foreground)]">
              描述你的任务，AI 会操控右侧浏览器完成操作
            </p>
          </div>
          <div className="mt-2 flex w-full max-w-[340px] flex-col gap-2">
            {SUGGESTIONS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => onSend(s)}
                className="btn-tint w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-left text-[12px] leading-5 text-[var(--muted-foreground)]"
              >
                {s}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {items.map((item) => {
            if (item.kind === 'user') {
              return (
                <div
                  key={item.id}
                  className="fade-up ml-auto max-w-[88%] whitespace-pre-wrap rounded-[var(--radius-lg)] bg-[var(--primary-soft)] px-3 py-2 text-[13px] leading-5"
                >
                  {item.text}
                </div>
              )
            }
            if (item.kind === 'tool') {
              return <ToolCallCard key={item.id} item={item} />
            }
            if (item.kind === 'notice') {
              return (
                <div
                  key={item.id}
                  className="flex items-center gap-1.5 px-1 text-[11px] leading-5 text-[var(--muted-foreground)]"
                >
                  <RefreshCw size={11} className="shrink-0 animate-spin" />
                  <span>{item.text}</span>
                </div>
              )
            }
            if (item.kind === 'command') {
              return (
                <div
                  key={item.id}
                  className="rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--muted)] px-3 py-2 text-[12px] leading-5 whitespace-pre-wrap text-[var(--muted-foreground)]"
                >
                  {item.title && (
                    <div className="mb-1 font-medium text-[var(--foreground)]">{item.title}</div>
                  )}
                  {item.text}
                </div>
              )
            }
            return (
              <div
                key={item.id}
                className={
                  item.error
                    ? 'rounded-[var(--radius-md)] border border-[var(--destructive)] px-3 py-2 text-[12px] leading-5'
                    : ''
                }
                style={item.error ? { color: 'var(--destructive)', background: 'var(--destructive-soft)' } : undefined}
              >
                <div className="md-body">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.text}</ReactMarkdown>
                </div>
              </div>
            )
          })}
          {showThinking && (
            <div className="flex items-center gap-1 pl-1 text-[var(--muted-foreground)]">
              <span className="thinking-dot" />
              <span className="thinking-dot" />
              <span className="thinking-dot" />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
