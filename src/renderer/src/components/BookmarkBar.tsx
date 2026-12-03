import { X } from 'lucide-react'
import type { Bookmark } from '../../../shared/types'

export default function BookmarkBar({
  bookmarks,
  onNavigate,
  onRemove
}: {
  bookmarks: Bookmark[]
  onNavigate: (url: string) => void
  onRemove: (id: string) => void
}) {
  return (
    <div className="hairline-bottom flex h-8 shrink-0 items-center gap-1 overflow-x-auto bg-[var(--background)] px-2">
      {bookmarks.length === 0 && (
        <span className="shrink-0 px-1 text-[11px] text-[var(--muted-foreground)]">暂无收藏</span>
      )}
      {bookmarks.map((bookmark) => (
        <div
          key={bookmark.id}
          className="group flex h-6 shrink-0 items-center rounded-[var(--radius-md)] hover:bg-[var(--muted)]"
        >
          <button
            type="button"
            title={bookmark.url}
            className="max-w-[160px] truncate px-2 text-[12px]"
            onClick={() => onNavigate(bookmark.url)}
          >
            {bookmark.title}
          </button>
          {/* A sibling button, not a nested one: a nested button would also
              fire the navigation. */}
          <button
            type="button"
            title="移除收藏"
            aria-label={`移除收藏 ${bookmark.title}`}
            className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted-foreground)] opacity-0 transition-opacity hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)] group-hover:opacity-100"
            onClick={() => onRemove(bookmark.id)}
          >
            <X size={11} />
          </button>
        </div>
      ))}
    </div>
  )
}
