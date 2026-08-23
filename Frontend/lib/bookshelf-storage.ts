// Local storage helpers for the Bookshelf tab.
// Server-side state (ratings/notes/progress) is the source of truth and synced
// from the backend; these helpers cover local-only caches and offline fallback,
// mirroring cinema-storage.ts.

import type { BookState, LibraryPayload, ShelfMeta } from "./bookshelf-types"

const KEY_PREFIX = "rkhs-bookshelf"
const K_VIEW_MODE = `${KEY_PREFIX}-view-mode`
const K_LIBRARY_CACHE = `${KEY_PREFIX}-library-cache`
const K_STATE_CACHE = `${KEY_PREFIX}-state-cache`
const K_SHELVES_META = `${KEY_PREFIX}-shelves-meta`

function safeStorage(): Storage | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function loadJSON<T>(key: string, fallback: T): T {
  const s = safeStorage()
  if (!s) return fallback
  try {
    const raw = s.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

export function saveJSON<T>(key: string, value: T) {
  const s = safeStorage()
  if (!s) return
  try {
    s.setItem(key, JSON.stringify(value))
  } catch {
    /* quota / private mode */
  }
}

// ---------------- View preference ----------------

/** "shelves" groups books by category onto shelf rows. */
export type BookViewMode = "shelves" | "grid" | "list"

export function loadViewMode(): BookViewMode {
  return loadJSON<BookViewMode>(K_VIEW_MODE, "shelves")
}

export function saveViewMode(mode: BookViewMode) {
  saveJSON(K_VIEW_MODE, mode)
}

// ---------------- Library / State caches ----------------

export function cacheLibrary(payload: LibraryPayload) {
  saveJSON(K_LIBRARY_CACHE, { ...payload, ts: Date.now() })
}

export function loadCachedLibrary(): (LibraryPayload & { ts: number }) | null {
  const data = loadJSON<(LibraryPayload & { ts: number }) | null>(
    K_LIBRARY_CACHE,
    null as never
  )
  return data || null
}

export function cacheState(state: Record<string, BookState>) {
  saveJSON(K_STATE_CACHE, state)
}

export function loadCachedState(): Record<string, BookState> {
  return loadJSON<Record<string, BookState>>(K_STATE_CACHE, {})
}

// ---------------- Shelf metadata cache ----------------

export function cacheShelvesMeta(meta: Record<string, ShelfMeta>) {
  saveJSON(K_SHELVES_META, meta)
}

export function loadCachedShelvesMeta(): Record<string, ShelfMeta> {
  return loadJSON<Record<string, ShelfMeta>>(K_SHELVES_META, {})
}

// ---------------- Status helpers ----------------

import type { ReadStatus } from "./bookshelf-types"

export const STATUS_LABEL: Record<ReadStatus, string> = {
  none: "Not on list",
  plan: "To read",
  reading: "Reading",
  completed: "Finished",
  dropped: "Dropped",
}

export const STATUS_OPTIONS: ReadStatus[] = [
  "none",
  "plan",
  "reading",
  "completed",
  "dropped",
]

// ---------------- Derived helpers ----------------

export function isReading(s?: BookState): boolean {
  return !!s && (s.status === "reading" || (!!s.currentPage && !!s.pageCount && s.currentPage > 1 && s.status !== "completed"))
}

export function progressPercent(s?: BookState): number | null {
  if (!s || !s.currentPage || !s.pageCount) return null
  const pct = (s.currentPage / s.pageCount) * 100
  if (pct <= 0 || pct >= 100) return null
  return Math.min(100, Math.max(0, pct))
}
