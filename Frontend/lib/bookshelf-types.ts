// Shared types for the Bookshelf feature

export type BookFormat = "pdf" | "epub" | "other"

export type ReadStatus = "none" | "plan" | "reading" | "completed" | "dropped"

export interface BookItem {
  id: string
  title: string
  author?: string | null
  year: number | null
  format: BookFormat
  /** Shelf path from the bookshelf root, slash-joined ("" = root level).
   *  e.g. "Educational/Machine Learning". */
  category: string
  /** Relative path to the book file on the server. */
  path: string
  /** Relative path to the folder holding the book (cover lives here). */
  dirPath: string
  filename: string
  cover: string | null
  description?: string
  size: string
  sizeBytes: number
  /** Total pages when known (pypdf server-side or learned from the viewer). */
  pageCount?: number | null
  /** Inline state attached by GET /library; stripped after merging client-side. */
  state?: BookState
}

export interface BookState {
  status: ReadStatus
  rating?: number | null
  review?: string
  notes?: string
  tags?: string[]
  favorite?: boolean
  currentPage?: number
  pageCount?: number
  lastReadAt?: number
  addedAt?: number
  updatedAt?: number
  startedAt?: number
  finishedAt?: number
}

export interface LibraryPayload {
  items: BookItem[]
  count: number
  /** Shelf paths that contain at least one book. */
  categories?: string[]
  /** Every shelf folder on disk, including empty ones. */
  shelves?: string[]
}

export interface TodoItem {
  id: string
  text: string
  done: boolean
}

/** Per-shelf extras stored server-side (.bookshelf_shelves.json). */
export interface ShelfMeta {
  tags?: string[]
  notes?: string
  todos?: TodoItem[]
  /** True when a shelf photo exists on the server. */
  photo?: boolean
  updatedAt?: number
}
