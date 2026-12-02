import { useRef, useState } from 'react'
import { Send, Square } from 'lucide-react'
import Button from './ui/Button'

export default function Composer({
  running,
  configured,
  onSend,
  onStop,
  onOpenSettings
}: {
  running: boolean
  configured: boolean
  onSend: (text: string) => void
  onStop: () => void
  onOpenSettings: () => void
}) {
  const [text, setText] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const submit = (): void => {
    if (running) return
    const value = text.trim()
    if (!value) return
    onSend(value)
    setText('')
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  const onInput = (event: React.ChangeEvent<HTMLTextAreaElement>): void => {
    setText(event.target.value)
    const el = event.target
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
  }

  return (
    <div className="hairline-top shrink-0 px-3 pb-3 pt-2">
      {!configured && (
        <button
          type="button"
          onClick={onOpenSettings}
          className="mb-2 w-full rounded-[var(--radius-md)] px-3 py-1.5 text-left text-[11px]"
          style={{ background: 'var(--warning-soft)', color: 'var(--warning)' }}
        >
          尚未配置 LLM 渠道，点击这里前往设置 →
        </button>
      )}
      <div className="flex items-end gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--card)] p-1.5 focus-within:border-[var(--ring)]">
        <textarea
          ref={textareaRef}
          className="max-h-[160px] min-h-[34px] flex-1 resize-none bg-transparent px-2 py-2 text-[13px] leading-5 outline-none placeholder:text-[var(--muted-foreground)]"
          rows={1}
          placeholder="描述你想让 AI 在网页上完成的任务…"
          value={text}
          onChange={onInput}
          onKeyDown={onKeyDown}
          disabled={running}
        />
        {running ? (
          <Button variant="danger" size="icon" onClick={onStop} title="停止">
            <Square size={14} />
          </Button>
        ) : (
          <Button
            size="icon"
            onClick={submit}
            disabled={!text.trim()}
            title="发送 (Enter)"
          >
            <Send size={14} />
          </Button>
        )}
      </div>
      <p className="mt-1.5 px-1 text-[10px] text-[var(--muted-foreground)]">
        Enter 发送 · Shift+Enter 换行 · AI 自动操作浏览器，请核对关键结果
      </p>
    </div>
  )
}
