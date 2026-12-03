import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookmarkX,
  Camera,
  Check,
  Clock,
  FileText,
  FolderHeart,
  Globe,
  Keyboard,
  Loader2,
  MousePointerClick,
  Pencil,
  RefreshCw,
  ScanSearch,
  Star,
  Type,
  X
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { ChatItem } from '../../../shared/types'

const ICONS: Record<string, LucideIcon> = {
  browser_snapshot: ScanSearch,
  browser_screenshot: Camera,
  browser_navigate: Globe,
  browser_click: MousePointerClick,
  browser_type: Type,
  browser_press_key: Keyboard,
  browser_scroll: ArrowDown,
  browser_read_text: FileText,
  browser_wait: Clock,
  browser_back: ArrowLeft,
  browser_forward: ArrowRight,
  browser_reload: RefreshCw,
  browser_bookmark_add: Star,
  browser_bookmark_list: FolderHeart,
  browser_bookmark_edit: Pencil,
  browser_bookmark_remove: BookmarkX
}

function argsSummary(name: string, args: unknown): string {
  const value = (args ?? {}) as Record<string, unknown>
  switch (name) {
    case 'browser_navigate':
      return String(value.url ?? '')
    case 'browser_click':
      return value.ref !== undefined ? `元素 ${String(value.ref)}` : ''
    case 'browser_type':
      return value.ref !== undefined
        ? `元素 ${String(value.ref)} ← ${String(value.text ?? '')}`
        : String(value.text ?? '')
    case 'browser_press_key':
      return String(value.key ?? '')
    case 'browser_scroll':
      return `${value.direction === 'up' ? '向上' : '向下'} ${value.amount ?? 700}px`
    case 'browser_read_text':
      return value.selector ? String(value.selector) : '整页文本'
    case 'browser_wait':
      return value.text ? `等待文本「${String(value.text)}」` : `等待 ${value.ms ?? 1000}ms`
    case 'browser_bookmark_add':
      return String(value.url ?? '当前页面')
    case 'browser_bookmark_remove':
      return String(value.url ?? value.title ?? '')
    case 'browser_bookmark_edit':
      return [value.newTitle, value.newUrl].filter(Boolean).join(' → ')
    default:
      return ''
  }
}

export default function ToolCallCard({
  item
}: {
  item: Extract<ChatItem, { kind: 'tool' }>
}): ReactNode {
  const Icon = ICONS[item.name] ?? Globe
  const summary = argsSummary(item.name, item.args)
  return (
    <div className="fade-up flex items-start gap-2.5 rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--card)] px-3 py-2">
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--primary-soft)] text-[var(--primary)]">
        <Icon size={12} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-[12px] font-medium">{item.label}</span>
          {summary && (
            <span className="min-w-0 truncate font-mono text-[11px] text-[var(--muted-foreground)]">
              {summary}
            </span>
          )}
          <span className="ml-auto shrink-0">
            {item.status === 'running' && (
              <Loader2 size={12} className="animate-spin text-[var(--primary)]" />
            )}
            {item.status === 'done' && <Check size={12} className="text-[var(--success)]" />}
            {item.status === 'error' && <X size={12} className="text-[var(--destructive)]" />}
          </span>
        </div>
        {item.summary && (
          <p className="mt-0.5 truncate text-[11px] leading-4 text-[var(--muted-foreground)]">
            {item.summary}
          </p>
        )}
      </div>
    </div>
  )
}
