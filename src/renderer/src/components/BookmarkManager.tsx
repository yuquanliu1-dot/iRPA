import { useMemo, useState } from 'react'
import { Check, ExternalLink, FolderHeart, Pencil, Trash2, X } from 'lucide-react'
import type { Bookmark } from '../../../shared/types'
import Button from './ui/Button'

export default function BookmarkManager({
  bookmarks,
  onNavigate,
  onEdit,
  onRemove,
  onClose
}: {
  bookmarks: Bookmark[]
  onNavigate: (url: string) => void
  /** Saves the edit; rejects when the change is refused, so the row stays open. */
  onEdit: (id: string, input: { title: string; url: string }) => Promise<void>
  onRemove: (id: string) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState({ title: '', url: '' })
  const [saving, setSaving] = useState(false)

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

  const startEditing = (bookmark: Bookmark): void => {
    setEditingId(bookmark.id)
    setDraft({ title: bookmark.title, url: bookmark.url })
  }

  const save = async (): Promise<void> => {
    if (!editingId) return
    setSaving(true)
    try {
      await onEdit(editingId, { title: draft.title.trim(), url: draft.url.trim() })
      setEditingId(null)
    } catch {
      // The browser pane shows the reason; keep the row open for a retry.
    } finally {
      setSaving(false)
    }
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') void save()
    if (event.key === 'Escape') setEditingId(null)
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
        {filtered.map((bookmark) =>
          editingId === bookmark.id ? (
            <div key={bookmark.id} className="flex items-center gap-2 px-2 py-1.5">
              <input
                className="input-base input-sm flex-1"
                autoFocus
                placeholder="名称"
                value={draft.title}
                onChange={(event) => setDraft((value) => ({ ...value, title: event.target.value }))}
                onKeyDown={onKeyDown}
              />
              <input
                className="input-base input-sm flex-[2] font-mono"
                placeholder="网址"
                value={draft.url}
                spellCheck={false}
                onChange={(event) => setDraft((value) => ({ ...value, url: event.target.value }))}
                onKeyDown={onKeyDown}
              />
              <Button variant="ghost" size="icon" title="保存" disabled={saving} onClick={() => void save()}>
                <Check size={13} />
              </Button>
              <Button variant="ghost" size="icon" title="取消" onClick={() => setEditingId(null)}>
                <X size={13} />
              </Button>
            </div>
          ) : (
            <div
              key={bookmark.id}
              className="group flex items-center gap-3 rounded-[var(--radius-md)] px-2 py-1.5 hover:bg-[var(--muted)]"
            >
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  title={bookmark.title}
                  className="block max-w-full truncate text-left text-[13px] font-medium"
                  onClick={() => onNavigate(bookmark.url)}
                >
                  {bookmark.title}
                </button>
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
                title="编辑"
                onClick={() => startEditing(bookmark)}
              >
                <Pencil size={13} />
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
          )
        )}
      </div>
    </div>
  )
}
