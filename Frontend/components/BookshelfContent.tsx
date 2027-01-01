"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Library,
  BookOpen,
  BookmarkPlus,
  CheckCircle2,
  Heart,
  BarChart3,
  Search,
  Loader2,
  RefreshCw,
  AlertCircle,
  WifiOff,
  Download,
  LayoutGrid,
  List as ListIcon,
  GalleryHorizontalEnd,
  X,
  FileText,
  BookMarked,
  Layers,
  SortAsc,
  Star,
  Folder,
  FolderOpen,
  ChevronRight,
  Plus,
  House,
  Settings,
  Upload,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Tabs,
  TabsList,
  TabsTrigger,
  TabsContent,
} from "@/components/ui/tabs"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { apiUrl } from "@/lib/api"

import BookCard from "./bookshelf/BookCard"
import type { BookCardMenu } from "./bookshelf/BookCard"
import BookDetail from "./bookshelf/BookDetail"
import ShelfSettings, { shelfPhotoUrl } from "./bookshelf/ShelfSettings"
import ReadingTimeStats from "./bookshelf/ReadingTimeStats"
import { flushReadingTimes } from "@/lib/bookshelf-reading-time"

import type {
  BookFormat,
  BookItem,
  BookState,
  LibraryPayload,
  ShelfMeta,
} from "@/lib/bookshelf-types"
import {
  cacheLibrary,
  cacheState,
  cacheShelvesMeta,
  loadCachedLibrary,
  loadCachedState,
  loadCachedShelvesMeta,
  loadViewMode,
  saveViewMode,
  type BookViewMode,
  isReading,
  progressPercent,
} from "@/lib/bookshelf-storage"

type SectionKey =
  | "library"
  | "continue"
  | "plan"
  | "reading"
  | "completed"
  | "favorites"
  | "stats"

type SortKey = "title" | "author" | "rating" | "recent" | "added" | "pages"

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: "recent", label: "Recently read" },
  { value: "added", label: "Recently added" },
  { value: "title", label: "Title (A→Z)" },
  { value: "author", label: "Author (A→Z)" },
  { value: "rating", label: "Your rating" },
  { value: "pages", label: "Page count" },
]

const FORMAT_FILTERS: { value: BookFormat | "all"; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { value: "all", label: "All", icon: Layers },
  { value: "pdf", label: "PDF", icon: FileText },
  { value: "epub", label: "EPUB", icon: BookMarked },
]

export default function BookshelfContent({ initialOpenBook = null }: { initialOpenBook?: string | null }) {
  const cached = useMemo(() => loadCachedLibrary(), [])
  const [books, setBooks] = useState<BookItem[]>(() => cached?.items ?? [])
  const [categories, setCategories] = useState<string[]>(() => cached?.categories ?? [])
  // Every folder on disk (incl. empty ones) — drives the shelf browser.
  const [allShelves, setAllShelves] = useState<string[]>(
    () => cached?.shelves ?? cached?.categories ?? []
  )
  const [stateMap, setStateMap] = useState<Record<string, BookState>>(() => loadCachedState())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [offline, setOffline] = useState(false)
  const [section, setSection] = useState<SectionKey>("library")
  const [formatFilter, setFormatFilter] = useState<BookFormat | "all">("all")
  const [search, setSearch] = useState("")
  const [sort, setSort] = useState<SortKey>("recent")
  const [viewMode, setViewMode] = useState<BookViewMode>(() => loadViewMode())
  const [openBookId, setOpenBookId] = useState<string | null>(initialOpenBook)

  // Folder browsing (nested shelves). [] == root of Documents/Bookshelf.
  const [browsePath, setBrowsePath] = useState<string[]>([])
  // New-shelf creation.
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState("")
  const [creatingFolderBusy, setCreatingFolderBusy] = useState(false)
  // Per-shelf metadata (tags / notes / todos / photo flag).
  const [metaMap, setMetaMap] = useState<Record<string, ShelfMeta>>(() => loadCachedShelvesMeta())
  const [settingsPath, setSettingsPath] = useState<string[] | null>(null)
  // Book upload into the current shelf.
  const [uploadingBooks, setUploadingBooks] = useState(false)
  const [draggingBooks, setDraggingBooks] = useState(false)
  const uploadInputRef = useRef<HTMLInputElement | null>(null)
  const pendingWrites = useRef(new Map<string, Promise<void>>())

  // Preserve the order of rapid edits to the same book or shelf.
  const queueWrite = useCallback((key: string, url: string, body: unknown) => {
    const previous = pendingWrites.current.get(key) ?? Promise.resolve()
    const next = previous.then(async () => {
      const res = await fetch(url, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      })
      if (!res.ok) throw new Error(`Could not save changes (${res.status})`)
    }).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Could not save changes")
    })
    pendingWrites.current.set(key, next)
    void next.then(() => {
      if (pendingWrites.current.get(key) === next) pendingWrites.current.delete(key)
    })
  }, [])
  const waitForWrites = useCallback(async () => {
    while (pendingWrites.current.size) await Promise.all(pendingWrites.current.values())
  }, [])

  const searchActive = search.trim().length > 0

  useEffect(() => { void flushReadingTimes() }, [])

  // Persist view mode + caches.
  useEffect(() => {
    saveViewMode(viewMode)
  }, [viewMode])
  useEffect(() => {
    if (books.length) cacheLibrary({ items: books, count: books.length, categories, shelves: allShelves })
  }, [books, categories, allShelves])
  useEffect(() => {
    if (Object.keys(stateMap).length) cacheState(stateMap)
  }, [stateMap])
  useEffect(() => {
    cacheShelvesMeta(metaMap)
  }, [metaMap])

  // Fetch library + state + shelf metadata.
  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      await waitForWrites()
      const [libRes, stateRes, metaRes] = await Promise.all([
        fetch(`/api/bookshelf/library`),
        fetch(`/api/bookshelf/state`),
        fetch(`/api/bookshelf/shelves-meta`),
      ])
      if (!libRes.ok) throw new Error(`Library request failed (${libRes.status})`)
      const lib: LibraryPayload = await libRes.json()
      const stateData: { state: Record<string, BookState> } = stateRes.ok
        ? await stateRes.json()
        : { state: {} }
      const metaData: { meta?: Record<string, ShelfMeta> } = metaRes.ok
        ? await metaRes.json()
        : {}
      const inline: Record<string, BookState> = {}
      for (const b of lib.items ?? []) {
        if (b.state) inline[b.id] = b.state
        delete (b as Partial<Record<"state", unknown>>).state
      }
      setBooks(lib.items ?? [])
      setCategories(lib.categories ?? [])
      setAllShelves(lib.shelves ?? lib.categories ?? [])
      setStateMap({ ...(stateData.state ?? {}), ...inline })
      if (metaData.meta) setMetaMap(metaData.meta)
      setOffline(false)
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Network error"
      setError(msg)
      setOffline(true)
    } finally {
      setLoading(false)
    }
  }, [waitForWrites])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      await refresh()
      void cancelled
    })()
    return () => {
      cancelled = true
    }
  }, [refresh])

  // Track browser online/offline.
  useEffect(() => {
    const onOnline = () => {
      setOffline(false)
      void refresh()
    }
    const onOffline = () => setOffline(true)
    window.addEventListener("online", onOnline)
    window.addEventListener("offline", onOffline)
    return () => {
      window.removeEventListener("online", onOnline)
      window.removeEventListener("offline", onOffline)
    }
  }, [refresh])

  // ---------------------- Derived data ----------------------

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    let list = books.filter((b) => {
      if (formatFilter !== "all" && b.format !== formatFilter) return false
      if (q) {
        const hay = `${b.title} ${b.author ?? ""} ${b.category}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
    list = list.filter((b) => sectionFilter(b, section, stateMap))
    list = sortBooks(list, sort, stateMap)
    return list
  }, [books, formatFilter, search, section, sort, stateMap])

  /** Sub-shelves visible at the current browse level. */
  const childFolders = useMemo(() => {
    if (section !== "library" || searchActive) return []
    const prefix = browsePath.join("/")
    const counts = new Map<string, number>()
    // Every folder on disk — including freshly created empty ones.
    for (const c of allShelves) {
      if (!c) continue
      const parts = c.split("/")
      if (
        parts.length > browsePath.length &&
        parts.slice(0, browsePath.length).join("/") === prefix
      ) {
        counts.set(parts[browsePath.length], counts.get(parts[browsePath.length]) ?? 0)
      }
    }
    for (const b of books) {
      if (!b.category) continue
      const parts = b.category.split("/")
      if (
        parts.length === browsePath.length + 1 &&
        parts.slice(0, browsePath.length).join("/") === prefix
      ) {
        counts.set(parts[browsePath.length], (counts.get(parts[browsePath.length]) ?? 0) + 1)
      }
    }
    return Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [allShelves, books, browsePath, section, searchActive])

  /** Books displayed in the current section / folder view. */
  const displayBooks = useMemo(() => {
    if (section !== "library") return filtered
    if (searchActive) return filtered
    const prefix = browsePath.join("/")
    return filtered.filter((b) => (b.category ?? "") === prefix)
  }, [filtered, section, searchActive, browsePath])

  const counts = useMemo(() => {
    return {
      library: books.length,
      continue: books.filter((b) => {
        const s = stateMap[b.id]
        return isReading(s) && !!progressPercent(s)
      }).length,
      plan: books.filter((b) => stateMap[b.id]?.status === "plan").length,
      reading: books.filter((b) => stateMap[b.id]?.status === "reading").length,
      completed: books.filter((b) => stateMap[b.id]?.status === "completed").length,
      favorites: books.filter((b) => stateMap[b.id]?.favorite).length,
    }
  }, [books, stateMap])

  // Group into shelf rows for the shelves view.
  const shelves = useMemo(() => {
    const map = new Map<string, BookItem[]>()
    for (const b of displayBooks) {
      const key = b.category || ""
      const arr = map.get(key)
      if (arr) arr.push(b)
      else map.set(key, [b])
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]))
  }, [displayBooks])

  // ---------------------- Handlers ----------------------

  const handleOpenBook = useCallback((b: BookItem) => setOpenBookId(b.id), [])

  const handleReadBook = useCallback((b: BookItem) => {
    if (b.format !== "pdf") return
    setOpenBookId(b.id)
  }, [])

  const handleStateChange = useCallback(
    (bookId: string, patch: Partial<BookState>) => {
      setStateMap((prev) => {
        const cur = prev[bookId] ?? { status: "none" as const }
        return { ...prev, [bookId]: { ...cur, ...patch, updatedAt: Date.now() } }
      })
      queueWrite(`book:${bookId}`, `/api/bookshelf/state/${encodeURIComponent(bookId)}`, patch)
    },
    [queueWrite]
  )

  const handleCreateFolder = useCallback(async () => {
    const name = newFolderName.trim()
    if (!name || creatingFolderBusy) return
    setCreatingFolderBusy(true)
    setError(null)
    try {
      const path = [...browsePath, name].map((p) => p.trim()).filter(Boolean).join("/")
      const res = await fetch(`/api/bookshelf/folders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || `Failed to create shelf (${res.status})`)
      }
      // The server sanitizes the name; use the returned path so navigation
      // matches what's on disk.
      const d = await res.json().catch(() => ({}))
      setNewFolderName("")
      setCreatingFolder(false)
      await refresh()
      const segs: string[] | undefined = d.path?.split("/").filter(Boolean)
      if (segs?.length) setBrowsePath(segs)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create shelf")
    } finally {
      setCreatingFolderBusy(false)
    }
  }, [newFolderName, creatingFolderBusy, browsePath, refresh])

  const handleMetaChange = useCallback(
    (path: string[], patch: Partial<ShelfMeta>) => {
      const key = path.join("/")
      setMetaMap((prev) => ({
        ...prev,
        [key]: { ...prev[key], ...patch, updatedAt: Date.now() },
      }))
      queueWrite(`shelf:${key}`, "/api/bookshelf/shelf-meta", { path: key, patch })
    },
    [queueWrite]
  )

  /** Returns an error message or null on success. Navigates to the renamed shelf. */
  const handleRenameShelf = useCallback(
    async (path: string[], newName: string): Promise<string | null> => {
      try {
        await waitForWrites()
        const res = await fetch(`/api/bookshelf/shelf-rename`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: path.join("/"), name: newName }),
        })
        const d = await res.json().catch(() => ({}))
        if (!res.ok) return d.error || `Rename failed (${res.status})`
        await refresh()
        const segs: string[] = d.path?.split("/").filter(Boolean)
        if (segs?.length && settingsPath?.join("/") === path.join("/")) {
          setBrowsePath(segs)
          setSettingsPath(segs)
        }
        return null
      } catch {
        return "Network error during rename"
      }
    },
    [refresh, settingsPath, waitForWrites]
  )

  /** Returns an error message or null on success. Navigates up after deletion. */
  const handleDeleteShelf = useCallback(
    async (path: string[]): Promise<string | null> => {
      try {
        await waitForWrites()
        const res = await fetch(
          `/api/bookshelf/folders?path=${encodeURIComponent(path.join("/"))}`,
          { method: "DELETE" }
        )
        const d = await res.json().catch(() => ({}))
        if (!res.ok) return d.error || `Delete failed (${res.status})`
        await refresh()
        setBrowsePath(path.slice(0, -1))
        setSettingsPath(null)
        return null
      } catch {
        return "Network error during delete"
      }
    },
    [refresh, waitForWrites]
  )

  const handleUploadBooks = useCallback(
    async (files: FileList | File[] | null) => {
      if (!files || files.length === 0) return
      setUploadingBooks(true)
      setError(null)
      try {
        const fd = new FormData()
        fd.set("path", browsePath.join("/"))
        for (const f of Array.from(files)) fd.append("files", f)
        const res = await fetch(apiUrl("/api/bookshelf/upload", { absolute: true }), { method: "POST", body: fd })
        const d = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(d.error || `Upload failed (${res.status})`)
        await refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed")
      } finally {
        setUploadingBooks(false)
        if (uploadInputRef.current) uploadInputRef.current.value = ""
      }
    },
    [browsePath, refresh]
  )

  const handleExport = useCallback((format: "json" | "csv" | "md") => {
    if (typeof window === "undefined") return
    window.open(`/api/bookshelf/export?format=${format}`, "_blank")
  }, [])

  /** Per-book copy/move/delete actions for kebab menus. */
  const handleBookAction = useCallback(
    async (action: "copy" | "move" | "delete", b: BookItem, target?: string) => {
      setError(null)
      try {
        await waitForWrites()
        let res: Response
        if (action === "delete") {
          res = await fetch(`/api/bookshelf/books/${encodeURIComponent(b.id)}`, {
            method: "DELETE",
          })
        } else {
          res = await fetch(`/api/bookshelf/books/${action}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: b.id, target }),
          })
        }
        const d = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(d.error || `${action} failed (${res.status})`)
        await refresh()
      } catch (err) {
        setError(err instanceof Error ? err.message : `${action} failed`)
      }
    },
    [refresh, waitForWrites]
  )

  const makeBookMenu = useCallback(
    (b: BookItem): BookCardMenu => ({
      shelves: allShelves,
      onCopy: (t: string) => void handleBookAction("copy", b, t),
      onMove: (t: string) => void handleBookAction("move", b, t),
      onDelete: () => void handleBookAction("delete", b),
    }),
    [allShelves, handleBookAction]
  )

  const openBook = openBookId ? books.find((b) => b.id === openBookId) ?? null : null
  const openState = openBookId ? stateMap[openBookId] : undefined

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header */}
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">Bookshelf</h1>
          <p className="text-sm text-zinc-500 dark:text-zinc-400">
            {books.length === 0
              ? "Drop PDFs or EPUBs into Documents/Bookshelf to get started."
              : `${books.length} book${books.length === 1 ? "" : "s"} · ${
                  Object.values(stateMap).filter((s) => s.status === "completed").length
                } finished · ${counts.reading} reading`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={refresh}
            disabled={loading}
            className="gap-1.5"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", loading && "animate-spin")} />
            Refresh
          </Button>
          <ExportMenu onExport={handleExport} />
          <div className="inline-flex rounded-md border border-zinc-200 dark:border-zinc-800 overflow-hidden">
            <Button
              variant={viewMode === "shelves" ? "secondary" : "ghost"}
              size="icon"
              className="rounded-none border-0 h-8 w-8"
              onClick={() => setViewMode("shelves")}
              aria-label="Shelves view"
            >
              <GalleryHorizontalEnd className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant={viewMode === "grid" ? "secondary" : "ghost"}
              size="icon"
              className="rounded-none border-0 h-8 w-8"
              onClick={() => setViewMode("grid")}
              aria-label="Grid view"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </Button>
            <Button
              variant={viewMode === "list" ? "secondary" : "ghost"}
              size="icon"
              className="rounded-none border-0 h-8 w-8"
              onClick={() => setViewMode("list")}
              aria-label="List view"
            >
              <ListIcon className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </header>

      {/* Disconnect banner */}
      {offline && (
        <div className="rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 px-3 py-2 flex items-center gap-2 text-xs text-amber-800 dark:text-amber-200">
          <WifiOff className="w-3.5 h-3.5" />
          <span className="flex-1">Couldn&apos;t reach the server — showing cached data.</span>
          <Button size="xs" variant="outline" onClick={refresh}>
            Retry
          </Button>
        </div>
      )}

      <Tabs value={section} onValueChange={(v) => setSection(v as SectionKey)}>
        <div className="overflow-x-auto -mx-2 px-2">
          <TabsList variant="line" className="h-9 inline-flex w-auto min-w-full">
            <SectionTab value="library" label="Library" icon={Library} count={counts.library} />
            <SectionTab value="continue" label="Continue" icon={BookOpen} count={counts.continue} />
            <SectionTab value="plan" label="To read" icon={BookmarkPlus} count={counts.plan} />
            <SectionTab value="reading" label="Reading" icon={BookMarked} count={counts.reading} />
            <SectionTab value="completed" label="Finished" icon={CheckCircle2} count={counts.completed} />
            <SectionTab value="favorites" label="Favorites" icon={Heart} count={counts.favorites} />
            <SectionTab value="stats" label="Stats" icon={BarChart3} count={undefined} />
          </TabsList>
        </div>

        <TabsContent value={section} className="mt-4 space-y-4">
          {section === "stats" ? (
            <StatsPanel books={books} state={stateMap} />
          ) : (
            <>
              {/* Breadcrumb + new shelf + upload (library only) */}
              {section === "library" && !searchActive && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:justify-between">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Breadcrumb path={browsePath} onNavigate={setBrowsePath} />
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => setSettingsPath(browsePath)}
                      aria-label={browsePath.length ? "Shelf settings" : "Bookshelf settings"}
                      title={browsePath.length ? "Shelf settings" : "Bookshelf settings"}
                    >
                      <Settings className="w-3.5 h-3.5 text-zinc-500" />
                    </Button>
                  </div>
                  <div className="flex items-center gap-2">
                    {creatingFolder ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault()
                          void handleCreateFolder()
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <Input
                          autoFocus
                          value={newFolderName}
                          onChange={(e) => setNewFolderName(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              setCreatingFolder(false)
                              setNewFolderName("")
                            }
                          }}
                          placeholder={`New shelf inside “${browsePath[browsePath.length - 1] ?? "All shelves"}”…`}
                          className="h-8 w-56 text-xs"
                        />
                        <Button size="sm" type="submit" disabled={!newFolderName.trim() || creatingFolderBusy}>
                          {creatingFolderBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                          Create
                        </Button>
                        <Button
                          size="sm"
                          type="button"
                          variant="ghost"
                          onClick={() => {
                            setCreatingFolder(false)
                            setNewFolderName("")
                          }}
                        >
                          Cancel
                        </Button>
                      </form>
                    ) : (
                      <>
                        <input
                          ref={uploadInputRef}
                          type="file"
                          accept=".pdf,.epub,application/pdf,application/epub+zip"
                          multiple
                          className="hidden"
                          onChange={(e) => void handleUploadBooks(e.target.files)}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          className="gap-1.5 self-start"
                          disabled={uploadingBooks}
                          onClick={() => uploadInputRef.current?.click()}
                        >
                          {uploadingBooks ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Upload className="w-3.5 h-3.5" />
                          )}
                          Add PDF{browsePath.length ? "" : "s"}
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          className="gap-1.5 self-start"
                          onClick={() => setCreatingFolder(true)}
                        >
                          <Plus className="w-3.5 h-3.5" />
                          New shelf
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}

              <FilterBar
                  search={search}
                  onSearch={setSearch}
                  formatFilter={formatFilter}
                  onFormatFilter={setFormatFilter}
                  sort={sort}
                  onSort={setSort}
              />

              {error && !offline && (
                <div className="rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/30 px-3 py-2 flex items-center gap-2 text-xs text-rose-700 dark:text-rose-200">
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span className="flex-1">{error}</span>
                </div>
              )}

              {section === "library" && !searchActive && !creatingFolder && (
                <div
                  onDragOver={(e) => { e.preventDefault(); setDraggingBooks(true) }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDraggingBooks(false) }}
                  onDrop={(e) => {
                    e.preventDefault(); setDraggingBooks(false)
                    if (!uploadingBooks) void handleUploadBooks(Array.from(e.dataTransfer.files))
                  }}
                  className={cn("rounded-lg border border-dashed p-3 flex flex-wrap items-center justify-center gap-2 text-xs",
                    draggingBooks ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-300 dark:border-zinc-700 text-zinc-500")}>
                  <Upload className="size-4" />
                  <span>Drop PDFs or EPUBs into {browsePath.join("/") || "All shelves"}</span>
                  <Button size="xs" variant="outline" disabled={uploadingBooks} onClick={() => uploadInputRef.current?.click()}>
                    {uploadingBooks ? "Uploading…" : "Browse files"}
                  </Button>
                </div>
              )}

              {loading && books.length === 0 ? (
                <CenteredMessage
                  icon={Loader2}
                  spinning
                  title="Loading your bookshelf…"
                  hint="Scanning Documents/Bookshelf."
                />
              ) : searchActive && section === "library" ? (
                // Global search results across every shelf.
                displayBooks.length === 0 ? (
                  <EmptyState section="library" formatFilter={formatFilter} search={search} />
                ) : (
                  <Results
                    items={displayBooks}
                    stateMap={stateMap}
                    viewMode={viewMode === "shelves" ? "grid" : viewMode}
                    menu={makeBookMenu}
                    onOpen={handleOpenBook}
                    onRead={handleReadBook}
                  />
                )
              ) : (
                <>
                  {/* Sub-shelf folders */}
                  {childFolders.length > 0 && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                      {childFolders.map(([name, count]) => {
                        const childPath = [...browsePath, name]
                        const childMeta = metaMap[childPath.join("/")] ?? {}
                        const childTags = (childMeta.tags ?? []).slice(0, 3)
                        return (
                          <div
                            key={name}
                            role="button"
                            tabIndex={0}
                            onClick={() => setBrowsePath(childPath)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault()
                                setBrowsePath(childPath)
                              }
                            }}
                            className="group/f relative text-left rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white/40 dark:bg-zinc-900/40 overflow-hidden hover:border-zinc-300 dark:hover:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800/60 transition-colors cursor-pointer focus-visible:ring-2 focus-visible:ring-zinc-400"
                          >
                            {childMeta.photo ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img
                                src={shelfPhotoUrl(childPath, childMeta.updatedAt)}
                                alt=""
                                loading="lazy"
                                className="h-20 w-full object-cover"
                              />
                            ) : null}
                            <div className={cn("p-3.5", childMeta.photo && "pt-3")}>
                              <div className="flex items-center gap-2">
                                <FolderOpen className="w-4 h-4 shrink-0 text-zinc-400 group-hover/f:text-zinc-600 dark:group-hover/f:text-zinc-300 transition-colors" />
                                <span className="text-xs font-medium truncate flex-1">{name}</span>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    setSettingsPath(childPath)
                                  }}
                                  aria-label={`Settings for ${name}`}
                                  title="Shelf settings"
                                  className="shrink-0 inline-flex items-center justify-center w-5 h-5 rounded-md text-zinc-400 opacity-0 group-hover/f:opacity-100 hover:text-zinc-700 dark:hover:text-zinc-200 transition-opacity"
                                >
                                  <Settings className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <p className="text-[10px] text-zinc-500 mt-1.5 tabular-nums">
                                {count} book{count === 1 ? "" : "s"}
                              </p>
                              {childTags.length > 0 && (
                                <div className="flex flex-wrap gap-1 mt-1.5">
                                  {childTags.map((t) => (
                                    <span
                                      key={t}
                                      className="inline-flex px-1.5 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 text-[9px] text-zinc-500 dark:text-zinc-400"
                                    >
                                      {t}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {/* Books at this level */}
                  {loading ? null : displayBooks.length === 0 && childFolders.length === 0 ? (
                    <EmptyState
                      section={section}
                      formatFilter={formatFilter}
                      search={search}
                      emptyFolder={browsePath.length > 0}
                    />
                  ) : displayBooks.length > 0 ? (
                    viewMode === "shelves" ? (
                      <ShelfView
                        shelves={shelves}
                        stateMap={stateMap}
                        menu={makeBookMenu}
                        onOpen={handleOpenBook}
                        onRead={handleReadBook}
                      />
                    ) : (
                      <Results
                        items={displayBooks}
                        stateMap={stateMap}
                        viewMode={viewMode}
                        menu={makeBookMenu}
                        onOpen={handleOpenBook}
                        onRead={handleReadBook}
                      />
                    )
                  ) : null}
                </>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>

      {/* Shelf settings dialog */}
      {settingsPath && (
        <ShelfSettings
          open
          onOpenChange={(o) => {
            if (!o) setSettingsPath(null)
          }}
          path={settingsPath}
          name={settingsPath[settingsPath.length - 1] ?? "All shelves"}
          meta={metaMap[settingsPath.join("/")] ?? {}}
          onMetaChange={(patch) => handleMetaChange(settingsPath, patch)}
          onRename={(newName) => handleRenameShelf(settingsPath, newName)}
          onDelete={() => handleDeleteShelf(settingsPath)}
        />
      )}

      {/* Detail dialog */}
      {openBook && (
        <BookDetail
          book={openBook}
          state={openState}
          open={!!openBook}
          onOpenChange={(o) => {
            if (!o) setOpenBookId(null)
          }}
          onStateChange={handleStateChange}
          onRefresh={refresh}
          onBeforeMove={waitForWrites}
          shelves={allShelves}
        />
      )}
    </div>
  )
}

// ---------------------- Sub-components ----------------------

function SectionTab({
  value,
  label,
  icon: Icon,
  count,
}: {
  value: SectionKey
  label: string
  icon: React.ComponentType<{ className?: string }>
  count: number | undefined
}) {
  return (
    <TabsTrigger value={value} className="gap-1.5 text-xs">
      <Icon className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">{label}</span>
      {typeof count === "number" && count > 0 && (
        <span className="inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full bg-zinc-200 dark:bg-zinc-800 text-[9px] tabular-nums text-zinc-600 dark:text-zinc-300">
          {count}
        </span>
      )}
    </TabsTrigger>
  )
}

function FilterBar({
  search,
  onSearch,
  formatFilter,
  onFormatFilter,
  sort,
  onSort,
  hideSearch,
}: {
  search: string
  onSearch: (v: string) => void
  formatFilter: BookFormat | "all"
  onFormatFilter: (v: BookFormat | "all") => void
  sort: SortKey
  onSort: (v: SortKey) => void
  hideSearch?: boolean
}) {
  return (
    <div className="space-y-2.5">
      {!hideSearch && (
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-zinc-400 pointer-events-none" />
            <Input
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              placeholder="Search title, author, shelf…"
              className="h-8 pl-8 pr-8 text-sm"
            />
            {search && (
              <button
                onClick={() => onSearch("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <Select value={sort} onValueChange={(v) => onSort(v as SortKey)}>
            <SelectTrigger className="h-8 w-44 text-xs">
              <SortAsc className="w-3.5 h-3.5" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORT_OPTIONS.map((s) => (
                <SelectItem key={s.value} value={s.value}>
                  {s.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {hideSearch && (
        <Select value={sort} onValueChange={(v) => onSort(v as SortKey)}>
          <SelectTrigger className="h-8 w-44 text-xs">
            <SortAsc className="w-3.5 h-3.5" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SORT_OPTIONS.map((s) => (
              <SelectItem key={s.value} value={s.value}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {FORMAT_FILTERS.map((f) => {
          const Icon = f.icon
          const active = formatFilter === f.value
          return (
            <button
              key={f.value}
              onClick={() => onFormatFilter(f.value)}
              className={cn(
                "inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] border transition-colors",
                active
                  ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-50 dark:text-zinc-900 dark:border-zinc-50"
                  : "border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800/60"
              )}
            >
              <Icon className="w-3 h-3" />
              {f.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function Breadcrumb({
  path,
  onNavigate,
}: {
  path: string[]
  onNavigate: (path: string[]) => void
}) {
  return (
    <nav className="flex items-center gap-1 text-xs min-w-0 overflow-x-auto" aria-label="Shelf path">
      <button
        onClick={() => onNavigate([])}
        className={cn(
          "inline-flex items-center gap-1 px-2 py-1 rounded-md border transition-colors whitespace-nowrap",
          path.length === 0
            ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-50 dark:text-zinc-900 dark:border-zinc-50"
            : "border-transparent text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800/60 hover:text-zinc-900 dark:hover:text-zinc-100"
        )}
      >
        <House className="w-3 h-3" />
        All shelves
      </button>
      {path.map((seg, i) => (
        <span key={`${i}-${seg}`} className="flex items-center gap-1">
          <ChevronRight className="w-3 h-3 text-zinc-300 dark:text-zinc-700 shrink-0" />
          <button
            onClick={() => onNavigate(path.slice(0, i + 1))}
            className={cn(
              "px-2 py-1 rounded-md border transition-colors whitespace-nowrap max-w-52 truncate",
              i === path.length - 1
                ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-50 dark:text-zinc-900 dark:border-zinc-50"
                : "border-transparent text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800/60 hover:text-zinc-900 dark:hover:text-zinc-100"
            )}
          >
            {seg}
          </button>
        </span>
      ))}
    </nav>
  )
}

function ShelfView({
  shelves,
  stateMap,
  onOpen,
  onRead,
  menu,
}: {
  shelves: [string, BookItem[]][]
  stateMap: Record<string, BookState>
  onOpen: (b: BookItem) => void
  onRead: (b: BookItem) => void
  menu?: (b: BookItem) => BookCardMenu
}) {
  return (
    <div className="space-y-6">
      {shelves.map(([category, items]) => (
        <section key={category || "_"} className="space-y-2">
          {category && (
            <div className="flex items-baseline justify-between px-0.5">
              <h2 className="text-sm font-semibold tracking-tight flex items-center gap-1.5">
                <GalleryHorizontalEnd className="w-3.5 h-3.5 text-zinc-400" />
                {category}
              </h2>
              <span className="text-[11px] text-zinc-500 tabular-nums">
                {items.length} book{items.length === 1 ? "" : "s"}
              </span>
            </div>
          )}
          <div className="flex items-end gap-3 overflow-x-auto pb-3 pt-1 px-0.5">
            {items.map((b) => (
              <BookCard
                key={b.id}
                book={b}
                state={stateMap[b.id]}
                fixedWidth={168}
                menu={menu?.(b)}
                onOpen={() => onOpen(b)}
                onRead={() => onRead(b)}
              />
            ))}
          </div>
          {/* Neutral hairline under the row of standing books */}
          <div className="h-px bg-zinc-200 dark:bg-zinc-800" />
        </section>
      ))}
    </div>
  )
}

function Results({
  items,
  stateMap,
  viewMode,
  onOpen,
  onRead,
  menu,
}: {
  items: BookItem[]
  stateMap: Record<string, BookState>
  viewMode: Exclude<BookViewMode, "shelves">
  onOpen: (b: BookItem) => void
  onRead: (b: BookItem) => void
  menu?: (b: BookItem) => BookCardMenu
}) {
  if (viewMode === "list") {
    return (
      <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white/40 dark:bg-zinc-900/40 divide-y divide-zinc-100 dark:divide-zinc-800 p-1.5">
        {items.map((b) => (
          <BookCard
            key={b.id}
            book={b}
            state={stateMap[b.id]}
            variant="list"
            menu={menu?.(b)}
            onOpen={() => onOpen(b)}
            onRead={() => onRead(b)}
          />
        ))}
      </div>
    )
  }
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
      {items.map((b) => (
        <BookCard
          key={b.id}
          book={b}
          state={stateMap[b.id]}
          menu={menu?.(b)}
          onOpen={() => onOpen(b)}
          onRead={() => onRead(b)}
        />
      ))}
    </div>
  )
}

function StatsPanel({
  books,
  state,
}: {
  books: BookItem[]
  state: Record<string, BookState>
}) {
  const total = books.length
  const finished = books.filter((b) => state[b.id]?.status === "completed").length
  const reading = books.filter((b) => isReading(state[b.id])).length
  const rated = books.filter((b) => typeof state[b.id]?.rating === "number")
  const avgRating = rated.length
    ? rated.reduce((sum, b) => sum + (state[b.id]?.rating ?? 0), 0) / rated.length
    : null
  const pagesRead = books.reduce(
    (sum, b) => sum + (state[b.id]?.currentPage ?? 0),
    0
  )

  const byCategory = useMemo(() => {
    const map = new Map<string, number>()
    for (const b of books) {
      // Group nested shelves by their top-level segment.
      const top = (b.category || "").split("/")[0] || "Unsorted"
      map.set(top, (map.get(top) ?? 0) + 1)
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1])
  }, [books])
  const maxCat = byCategory[0]?.[1] ?? 1

  return (
    <div className="space-y-4">
      <ReadingTimeStats />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <StatCell label="Books" value={String(total)} icon={Library} />
        <StatCell label="Finished" value={String(finished)} icon={CheckCircle2} />
        <StatCell label="In progress" value={String(reading)} icon={BookOpen} />
        <StatCell
          label="Avg rating"
          value={avgRating != null ? `${avgRating.toFixed(1)}/10` : "—"}
          icon={Star}
        />
      </div>
      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-4 bg-white/40 dark:bg-zinc-900/40">
        <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500 mb-3">
          Books per shelf
        </h3>
        <div className="space-y-2">
          {byCategory.map(([cat, n]) => (
            <div key={cat} className="flex items-center gap-2 text-xs">
              <span className="w-32 truncate text-zinc-600 dark:text-zinc-300">{cat}</span>
              <div className="flex-1 h-2 rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-zinc-500 dark:bg-zinc-400"
                  style={{ width: `${(n / maxCat) * 100}%` }}
                />
              </div>
              <span className="tabular-nums text-zinc-500 w-6 text-right">{n}</span>
            </div>
          ))}
        </div>
      </div>
      <p className="text-[11px] text-zinc-500 text-center">
        {pagesRead > 0 ? `You've turned ${pagesRead.toLocaleString()} pages so far. Keep going.` : ""}
      </p>
    </div>
  )
}

function StatCell({
  label,
  value,
  icon: Icon,
}: {
  label: string
  value: string
  icon: React.ComponentType<{ className?: string }>
}) {
  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-3.5 bg-white/40 dark:bg-zinc-900/40">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-zinc-500">
        <Icon className="w-3.5 h-3.5" />
        {label}
      </div>
      <div className="text-xl font-semibold tabular-nums mt-1">{value}</div>
    </div>
  )
}

function ExportMenu({
  onExport,
}: {
  onExport: (format: "json" | "csv" | "md") => void
}) {
  return (
    <Select onValueChange={(v) => onExport(v as "json" | "csv" | "md")}>
      <SelectTrigger className="h-8 w-32 text-xs">
        <Download className="w-3.5 h-3.5" />
        <SelectValue placeholder="Export" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="json">JSON</SelectItem>
        <SelectItem value="csv">CSV</SelectItem>
        <SelectItem value="md">Markdown</SelectItem>
      </SelectContent>
    </Select>
  )
}

function EmptyState({
  section,
  formatFilter,
  search,
  emptyFolder,
}: {
  section: SectionKey
  formatFilter: BookFormat | "all"
  search: string
  emptyFolder?: boolean
}) {
  if (search) {
    return (
      <CenteredMessage
        icon={Search}
        title="No results"
        hint={`Nothing matches “${search}”. Try a different keyword or clear filters.`}
      />
    )
  }
  const emptyMessages: Record<SectionKey, { title: string; hint: string }> = {
    library: emptyFolder
      ? {
          title: "This shelf is empty",
          hint: "Drop PDFs into this folder on the server, create a sub-shelf with “New shelf”, or go back up one level.",
        }
      : {
          title: "Your bookshelf is empty",
          hint: "Drop PDF or EPUB files into Documents/Bookshelf/<Category>/ on the server — subfolders become nested shelves you can click into.",
        },
    continue: {
      title: "Nothing in progress",
      hint: "Start reading a PDF — your current page is saved automatically and shows up here.",
    },
    plan: {
      title: "To-read list is empty",
      hint: "Open any book and set its status to “To read” to save it for later.",
    },
    reading: {
      title: "Not reading anything",
      hint: "Mark a book as “Reading” to keep track of it here.",
    },
    completed: {
      title: "No finished books yet",
      hint: "Once you finish a book it will show up here.",
    },
    favorites: {
      title: "No favorites yet",
      hint: "Tap the heart on any book to add it to your favorites.",
    },
    stats: {
      title: "No stats yet",
      hint: "Start reading — your activity shows up here.",
    },
  }
  const m = emptyMessages[section]
  return (
    <div className="rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 p-10 flex flex-col items-center gap-3 text-center bg-white/40 dark:bg-zinc-900/40">
      <div className="w-12 h-12 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-500">
        {section === "library" ? (
          <Folder className="w-5 h-5" />
        ) : section === "continue" || section === "reading" ? (
          <BookOpen className="w-5 h-5" />
        ) : section === "plan" ? (
          <BookmarkPlus className="w-5 h-5" />
        ) : section === "completed" ? (
          <CheckCircle2 className="w-5 h-5" />
        ) : section === "favorites" ? (
          <Heart className="w-5 h-5" />
        ) : (
          <BarChart3 className="w-5 h-5" />
        )}
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{m.title}</h3>
        <p className="text-xs text-zinc-500 max-w-md">{m.hint}</p>
      </div>
      {formatFilter !== "all" && (
        <span className="text-[10px] uppercase tracking-wider text-zinc-400">
          filter: {formatFilter}
        </span>
      )}
    </div>
  )
}

function CenteredMessage({
  icon: Icon,
  title,
  hint,
  spinning,
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  hint?: string
  spinning?: boolean
}) {
  return (
    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 p-10 flex flex-col items-center gap-3 text-center bg-white/40 dark:bg-zinc-900/40">
      <div className="w-12 h-12 rounded-full bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-500">
        <Icon className={cn("w-5 h-5", spinning && "animate-spin")} />
      </div>
      <div className="space-y-1">
        <h3 className="text-sm font-medium">{title}</h3>
        {hint && <p className="text-xs text-zinc-500 max-w-md">{hint}</p>}
      </div>
    </div>
  )
}

// ---------------------- Helpers ----------------------

function sectionFilter(
  b: BookItem,
  section: SectionKey,
  stateMap: Record<string, BookState>
): boolean {
  switch (section) {
    case "library":
      return true
    case "continue":
      return isReading(stateMap[b.id]) && !!progressPercent(stateMap[b.id])
    case "plan":
      return stateMap[b.id]?.status === "plan"
    case "reading":
      return stateMap[b.id]?.status === "reading"
    case "completed":
      return stateMap[b.id]?.status === "completed"
    case "favorites":
      return !!stateMap[b.id]?.favorite
    default:
      return true
  }
}

function sortBooks(
  list: BookItem[],
  sort: SortKey,
  stateMap: Record<string, BookState>
): BookItem[] {
  const arr = [...list]
  switch (sort) {
    case "title":
      arr.sort((a, b) => (a.title || "").localeCompare(b.title || ""))
      return arr
    case "author":
      arr.sort((a, b) =>
        (a.author ?? "zzz").localeCompare(b.author ?? "zzz") ||
        (a.title || "").localeCompare(b.title || "")
      )
      return arr
    case "rating":
      arr.sort(
        (a, b) => (stateMap[b.id]?.rating || 0) - (stateMap[a.id]?.rating || 0)
      )
      return arr
    case "pages":
      arr.sort((a, b) => (b.pageCount ?? 0) - (a.pageCount ?? 0))
      return arr
    case "added":
      arr.sort((a, b) => (stateMap[a.id]?.addedAt ?? 0) - (stateMap[b.id]?.addedAt ?? 0))
      return arr
    case "recent":
    default:
      arr.sort((a, b) => {
        const ta = stateMap[a.id]?.lastReadAt ?? 0
        const tb = stateMap[b.id]?.lastReadAt ?? 0
        if (ta && tb) return tb - ta
        if (ta) return -1
        if (tb) return 1
        return (a.title || "").localeCompare(b.title || "")
      })
      return arr
  }
}
