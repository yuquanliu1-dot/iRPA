import { useMemo, useRef, useState } from 'react'
import { ExternalLink, FolderHeart, Trash2, X } from 'lucide-react'
import type { Bookmark } from '../../../shared/types'
import Button from './ui/Button'

export default function BookmarkManager({
  bookmarks,
  onNavigate,
  onRename,
  onRemove,
  onClose
}: {
  bookmarks: Bookmark[]
  onNavigate: (url: string) => void
  onRename: (id: string, title: string) => void
  onRemove: (id: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  // The same edit can be committed twice (Enter, then the blur that follows).
  const committedRef = useRef<string | null>(null)

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const matched = needle
      ? bookmarks.filter(
          (bookmark) =>
            bookmark.title.toLowerCase().includes(needle) || bookmark.url.toLowerCase().includes(needle)
        )
      : bookmarks
    return matched.slice().sort((a, b) => b.createdAt - a.createdAt)
  }, [bookmarks, query])

  const startEditing = (id: string): void => {
    committedRef.current = null
    setEditingId(id)
  }

  const commit = (bookmark: Bookmark, value: string): void => {
    if (committedRef.current === bookmark.id) return
    committedRef.current = bookmark.id
    const title = value.trim()
    if (title && title !== bookmark.title) onRename(bookmark.id, title)
    setEditingId(null)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-[var(--background)]">
      <div className="hairline-bottom flex h-12 shrink-0 items-center gap-2 px-4">
        <FolderHeart size={16} className="text-[var(--muted-foreground)]" />
        <span className="text-[13px] font-semibold">收藏夹</span>
        <span className="text-[11px] text-[var(--muted-foreground)]">{bookmarks.length} 条</span>
        <div className="ml-auto flex items-center gap-2">
          <input
            className="input-base input-sm w-[220px]"
            placeholder="搜索标题或网址"
            value={query}
            spellCheck={false}
            onChange={(event) => setQuery(event.target.value)}
          />
          <Button variant="ghost" size="icon" title="返回浏览器" onClick={onClose}>
            <X size={14} />
          </Button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {bookmarks.length === 0 && (
          <p className="px-1 py-6 text-[12px] text-[var(--muted-foreground)]">
            还没有收藏。在地址栏右侧点击 ★ 即可收藏当前网页。
          </p>
        )}
        {bookmarks.length > 0 && filtered.length === 0 && (
          <p className="px-1 py-6 text-[12px] text-[var(--muted-foreground)]">
            没有匹配「{query.trim()}」的收藏。
          </p>
        )}
        {filtered.map((bookmark) => (
          <div
            key={bookmark.id}
            className="group flex items-center gap-3 rounded-[var(--radius-md)] px-2 py-1.5 hover:bg-[var(--muted)]"
          >
            <div className="min-w-0 flex-1">
              {editingId === bookmark.id ? (
                <input
                  className="input-base input-sm"
                  autoFocus
                  defaultValue={bookmark.title}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Enter') commit(bookmark, event.currentTarget.value)
                    if (event.key === 'Escape') {
                      committedRef.current = bookmark.id
                      setEditingId(null)
                    }
                  }}
                  onBlur={(event) => commit(bookmark, event.currentTarget.value)}
                />
              ) : (
                <button
                  type="button"
                  title="点击改名"
                  className="block max-w-full truncate text-left text-[13px] font-medium"
                  onClick={() => startEditing(bookmark.id)}
                >
                  {bookmark.title}
                </button>
              )}
              <button
                type="button"
                title={bookmark.url}
                className="block max-w-full truncate font-mono text-[11px] text-[var(--muted-foreground)]"
                onClick={() => onNavigate(bookmark.url)}
              >
                {bookmark.url}
              </button>
            </div>
            <Button
              variant="ghost"
              size="icon"
              title="打开"
              onClick={() => onNavigate(bookmark.url)}
            >
              <ExternalLink size={13} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              title="移除收藏"
              onClick={() => onRemove(bookmark.id)}
            >
              <Trash2 size={13} />
            </Button>
          </div>
        ))}
      </div>
    </div>
  )
}
