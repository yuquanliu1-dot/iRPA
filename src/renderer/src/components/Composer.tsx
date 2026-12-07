import { useRef, useState } from 'react'
import { Send, Square } from 'lucide-react'
import Button from './ui/Button'

/** A command the composer handles itself; anything else goes to the agent. */
export interface SlashCommand {
  name: string
  description: string
}

export const SLASH_COMMANDS: SlashCommand[] = [
  { name: '/new', description: '新建会话' },
  { name: '/settings', description: '打开设置' },
  { name: '/stop', description: '停止当前运行' }
]

export default function Composer({
  running,
  configured,
  onSend,
  onStop,
  onOpenSettings,
  onNewSession
}: {
  running: boolean
  configured: boolean
  onSend: (text: string) => void
  onStop: () => void
  onOpenSettings: () => void
  onNewSession: () => void
}) {
  const [text, setText] = useState('')
  const [menu, setMenu] = useState<{ items: SlashCommand[]; index: number } | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const caretRef = useRef(0)

  /** The word the caret is in, when it starts with a slash. */
  const trigger = (value: string, caret: number): string | null => {
    const before = value.slice(0, caret)
    const start = Math.max(before.lastIndexOf(' '), before.lastIndexOf('\n')) + 1
    const word = before.slice(start)
    return word.startsWith('/') ? word : null
  }

  /** Show the commands that match what has been typed after the slash. */
  const syncMenu = (value: string, caret: number): void => {
    const word = trigger(value, caret)
    if (!word) {
      setMenu(null)
      return
    }
    const items = SLASH_COMMANDS.filter((command) => command.name.startsWith(word.toLowerCase()))
    setMenu(items.length ? { items, index: 0 } : null)
  }

  const runCommand = (command: SlashCommand): void => {
    if (command.name === '/new') onNewSession()
    if (command.name === '/settings') onOpenSettings()
    if (command.name === '/stop') onStop()
  }

  const submit = (): void => {
    if (running) return
    const value = text.trim()
    if (!value) return
    const command = SLASH_COMMANDS.find((item) => item.name === value)
    if (command) {
      runCommand(command)
    } else {
      onSend(value)
    }
    setText('')
    setMenu(null)
    if (textareaRef.current) textareaRef.current.style.height = 'auto'
  }

  /** Put the command into the input, keeping what was typed around it. */
  const accept = (command: SlashCommand): void => {
    const el = textareaRef.current
    const caret = caretRef.current
    const before = text.slice(0, caret)
    const start = Math.max(before.lastIndexOf(' '), before.lastIndexOf('\n')) + 1
    const next = `${text.slice(0, start)}${command.name} ${text.slice(caret)}`
    setText(next)
    setMenu(null)
    const position = start + command.name.length + 1
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(position, position)
      caretRef.current = position
    })
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (menu) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault()
        const step = event.key === 'ArrowDown' ? 1 : -1
        setMenu({
          ...menu,
          index: (menu.index + step + menu.items.length) % menu.items.length
        })
        return
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault()
        accept(menu.items[menu.index])
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        setMenu(null)
        return
      }
    }
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      submit()
    }
  }

  const onInput = (event: React.ChangeEvent<HTMLTextAreaElement>): void => {
    const value = event.target.value
    setText(value)
    const el = event.target
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`
    caretRef.current = el.selectionStart ?? value.length
    syncMenu(value, caretRef.current)
  }

  const onCaretMove = (event: React.SyntheticEvent<HTMLTextAreaElement>): void => {
    const el = event.currentTarget
    caretRef.current = el.selectionStart ?? el.value.length
    syncMenu(el.value, caretRef.current)
  }

  return (
    <div className="hairline-top relative shrink-0 px-3 pb-3 pt-2">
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
      {menu && (
        <div className="absolute bottom-full left-3 right-3 z-10 mb-2 overflow-hidden rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--card)] shadow-lg">
          {menu.items.map((command, index) => (
            <button
              key={command.name}
              type="button"
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[12px]"
              style={{ background: index === menu.index ? 'var(--muted)' : 'transparent' }}
              onMouseDown={(event) => {
                // Keep the caret in the input while the button is pressed.
                event.preventDefault()
                accept(command)
              }}
            >
              <span className="font-mono text-[var(--foreground)]">{command.name}</span>
              <span className="truncate text-[var(--muted-foreground)]">{command.description}</span>
            </button>
          ))}
        </div>
      )}
      <div className="flex items-end gap-2 rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--card)] p-1.5 focus-within:border-[var(--ring)]">
        <textarea
          ref={textareaRef}
          className="max-h-[160px] min-h-[34px] flex-1 resize-none bg-transparent px-2 py-2 text-[13px] leading-5 outline-none placeholder:text-[var(--muted-foreground)]"
          rows={1}
          placeholder="描述你想让 AI 在网页上完成的任务… 输入 / 查看命令"
          value={text}
          onChange={onInput}
          onKeyDown={onKeyDown}
          onKeyUp={onCaretMove}
          onSelect={onCaretMove}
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
        Enter 发送 · Shift+Enter 换行 · 输入 / 选择命令 · AI 自动操作浏览器，请核对关键结果
      </p>
    </div>
  )
}
