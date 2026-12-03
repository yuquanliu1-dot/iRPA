import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { canonicalUrl, isBookmarkableUrl, type Bookmark } from '../shared/types'
import { normalizeUrl } from './browser'

interface BookmarkFile {
  bookmarks: Bookmark[]
}

let cache: BookmarkFile | null = null
const listeners = new Set<(bookmarks: Bookmark[]) => void>()

function bookmarkFile(): string {
  return path.join(app.getPath('userData'), 'irpa-bookmarks.json')
}

function load(): BookmarkFile {
  if (cache) return cache
  try {
    const raw = JSON.parse(fs.readFileSync(bookmarkFile(), 'utf8')) as BookmarkFile
    cache = { bookmarks: Array.isArray(raw.bookmarks) ? raw.bookmarks : [] }
  } catch {
    cache = { bookmarks: [] }
  }
  return cache
}

function persist(): void {
  if (!cache) return
  fs.mkdirSync(path.dirname(bookmarkFile()), { recursive: true })
  fs.writeFileSync(bookmarkFile(), JSON.stringify(cache), { mode: 0o600 })
}

/** Tell every listener that the collection changed. */
function notify(): void {
  const snapshot = listBookmarks()
  for (const listener of listeners) {
    try {
      listener(snapshot)
    } catch (error) {
      console.error('[iRPA] 收藏夹通知失败:', error)
    }
  }
}

/** The title of a bookmark without a page title is its host. */
function fallbackTitle(url: string): string {
  try {
    return new URL(url).hostname || url
  } catch {
    return url
  }
}

export function listBookmarks(): Bookmark[] {
  return load().bookmarks.slice()
}

export function findBookmarkByUrl(url: string): Bookmark | undefined {
  const target = canonicalUrl(url)
  return listBookmarks().find((bookmark) => canonicalUrl(bookmark.url) === target)
}

/**
 * Save an address. The same address is never stored twice: saving it again
 * keeps the existing entry, the way a browser treats a bookmarked page.
 */
export function addBookmark(input: { url: string; title?: string }): Bookmark {
  const url = normalizeUrl(input.url)
  if (!isBookmarkableUrl(url)) throw new Error('该网址不能收藏')
  const store = load()
  const existing = findBookmarkByUrl(url)
  if (existing) return existing
  const bookmark: Bookmark = {
    id: `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title: input.title?.trim() || fallbackTitle(url),
    url,
    createdAt: Date.now()
  }
  store.bookmarks.push(bookmark)
  persist()
  notify()
  return bookmark
}

export function removeBookmark(id: string): boolean {
  const store = load()
  const before = store.bookmarks.length
  store.bookmarks = store.bookmarks.filter((bookmark) => bookmark.id !== id)
  if (store.bookmarks.length === before) return false
  persist()
  notify()
  return true
}

/**
 * Change a bookmark's title and/or address. The address is checked the same
 * way as when adding one, and it must not collide with another bookmark.
 */
export function editBookmark(id: string, input: { title?: string; url?: string }): Bookmark {
  const store = load()
  const bookmark = store.bookmarks.find((item) => item.id === id)
  if (!bookmark) throw new Error('收藏不存在')
  const nextTitle = input.title?.trim()
  if (nextTitle !== undefined && !nextTitle) throw new Error('标题不能为空')
  if (input.url !== undefined) {
    const nextUrl = normalizeUrl(input.url)
    if (!isBookmarkableUrl(nextUrl)) throw new Error('该网址不能收藏')
    const clash = store.bookmarks.find(
      (item) => item.id !== id && canonicalUrl(item.url) === canonicalUrl(nextUrl)
    )
    if (clash) throw new Error(`该网址已被收藏：${clash.title}`)
    bookmark.url = nextUrl
  }
  if (nextTitle !== undefined) bookmark.title = nextTitle
  persist()
  notify()
  return bookmark
}

/** Watch the collection, so the UI follows changes made by the agent too. */
export function subscribe(listener: (bookmarks: Bookmark[]) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
