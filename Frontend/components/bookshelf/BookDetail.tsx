"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Star,
  Heart,
  X,
  Calendar,
  FileText,
  BookOpen,
  Check,
  ChevronDown,
  BookmarkPlus,
  CheckCircle2,
  XCircle,
  Tag,
  ImageOff,
  Upload,
  Trash2,
  Loader2,
  Download,
  Layers,
  FolderInput,
  ImagePlus,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { apiUrl } from "@/lib/api"

import type { BookItem, BookState, ReadStatus } from "@/lib/bookshelf-types"
import { STATUS_LABEL, STATUS_OPTIONS } from "@/lib/bookshelf-storage"
import { coverUrl, fileUrl } from "./BookCard"
import PdfReader from "./PdfReader"

const STATUS_ICON: Record<ReadStatus, React.ComponentType<{ className?: string }>> = {
  none: BookmarkPlus,
  plan: BookmarkPlus,
  reading: BookOpen,
  completed: CheckCircle2,
  dropped: XCircle,
}

export interface BookDetailProps {
  book: BookItem
  state?: BookState
  open: boolean
  onOpenChange: (open: boolean) => void
  onStateChange: (bookId: string, patch: Partial<BookState>) => void
  /** Reload the library (e.g. after a cover upload). */
  onRefresh?: () => void
  onBeforeMove?: () => Promise<void>
  shelves?: string[]
}

export default function BookDetail({
  book,
  state,
  open,
  onOpenChange,
  onStateChange,
  onRefresh,
  onBeforeMove,
  shelves = [],
}: BookDetailProps) {
  const [coverFailed, setCoverFailed] = useState(false)
  const [coverVersion, setCoverVersion] = useState<number>(0)
  const [readerOpen, setReaderOpen] = useState(false)
  const [shelfPickerOpen, setShelfPickerOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCoverFailed(false)
    setCoverVersion(0)
    setReaderOpen(false)
    setShelfPickerOpen(false)
  }, [open, book.id])

  const cover = useMemo(() => coverUrl(book, coverVersion), [book, coverVersion])
  const showCover = cover && !coverFailed

  // While the reader is open, Esc / overlay clicks must close the READER
  // first, not the whole detail dialog.
  const handleDialogChange = useCallback(
    (o: boolean) => {
      if (!o && readerOpen) {
        setReaderOpen(false)
        return
      }
      onOpenChange(o)
    },
    [readerOpen, onOpenChange]
  )

  const updateField = useCallback(
    (patch: Partial<BookState>) => {
      onStateChange(book.id, patch)
    },
    [book.id, onStateChange]
  )

  // Resume at the last page read (default to first unread page).
  const resumePage = state?.currentPage && state.currentPage > 1 ? state.currentPage : 1
  const pageCount = book.pageCount ?? state?.pageCount ?? undefined

  const handleReaderProgress = useCallback(
    (info: { currentPage: number; pageCount: number }) => {
      const patch: Partial<BookState> = {
        currentPage: info.currentPage,
        pageCount: info.pageCount,
        lastReadAt: Date.now(),
      }
      if (!state?.startedAt) patch.startedAt = Date.now()
      if (state?.status === "none" || state?.status === "plan") patch.status = "reading"
      if (pageCount && info.currentPage >= pageCount && state?.status !== "completed") {
        patch.status = "completed"
        patch.finishedAt = Date.now()
      }
      updateField(patch)
    },
    [state?.startedAt, state?.status, pageCount, updateField]
  )

  return (
    <>
      <Dialog open={open} onOpenChange={handleDialogChange}>
        <DialogContent
          showCloseButton={false}
          className={cn("w-[min(96vw,900px)] sm:max-w-4xl p-0 overflow-hidden bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-50 max-h-[92vh] overflow-y-auto",
            readerOpen && "!top-0 !left-0 !translate-x-0 !translate-y-0 !w-screen !max-w-none !h-dvh !max-h-none !rounded-none !block !overflow-hidden !p-0")}
        >
          <DialogTitle className="sr-only">{book.title}</DialogTitle>

          {/* Header: cover | title + meta + actions */}
          <div className="relative px-5 pt-5 pb-3 flex gap-5 items-start shrink-0">
            {/* Cover with upload overlay */}
            <div className="relative w-32 sm:w-40 aspect-[2/3] shrink-0 rounded-lg overflow-hidden bg-zinc-200 dark:bg-zinc-900 ring-1 ring-zinc-200 dark:ring-zinc-800 shadow-xl shadow-black/30 dark:shadow-black/60 group/cover">
              {showCover ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  key={`cover-${coverVersion}`}
                  src={cover ?? ""}
                  alt={book.title}
                  onError={() => setCoverFailed(true)}
                  className="w-full h-full object-cover [image-rendering:-webkit-optimize-contrast]"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center text-zinc-400 gap-1.5 p-3 text-center bg-gradient-to-br from-zinc-100 to-zinc-300 dark:from-zinc-800 dark:to-zinc-900">
                  <ImageOff className="w-6 h-6" />
                  <span className="text-[10px] leading-snug line-clamp-4">{book.title}</span>
                </div>
              )}
              <CoverUploader
                bookId={book.id}
                hasArt={!!book.cover}
                onUploaded={() => {
                  setCoverVersion(Date.now())
                  onRefresh?.()
                }}
              />
              {(!!book.cover || !!showCover) && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await fetch(`/api/bookshelf/cover/${encodeURIComponent(book.id)}`, {
                        method: "DELETE",
                      })
                      onRefresh?.()
                    } catch {
                      /* ignore */
                    }
                  }}
                  aria-label="Remove cover"
                  className="absolute bottom-1.5 right-1.5 z-30 inline-flex items-center justify-center w-6 h-6 rounded-md bg-black/50 text-white opacity-0 group-hover/cover:opacity-100 hover:bg-black/70 transition-opacity"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge variant="secondary" className="uppercase">{book.format}</Badge>
                <Badge variant="outline" className="gap-1">
                  <Layers className="w-3 h-3" />
                  {book.category}
                </Badge>
                {book.year && (
                  <Badge variant="outline" className="gap-1">
                    <Calendar className="w-3 h-3" />
                    {book.year}
                  </Badge>
                )}
                {!!pageCount && (
                  <Badge variant="outline" className="gap-1 tabular-nums">
                    <FileText className="w-3 h-3" />
                    {pageCount} pages
                  </Badge>
                )}
                <Badge variant="outline">{book.size}</Badge>
              </div>
              <h2 className="text-xl sm:text-2xl font-semibold tracking-tight leading-tight">
                {book.title}
              </h2>
              {book.author && (
                <p className="text-sm text-zinc-500 dark:text-zinc-400">by {book.author}</p>
              )}
              {book.description && (
                <p className="text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed line-clamp-3 whitespace-pre-line">
                  {book.description}
                </p>
              )}

              {/* Primary actions */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {book.format === "pdf" ? (
                  <Button size="sm" onClick={() => setReaderOpen(true)} className="gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" />
                    {state?.currentPage && state.currentPage > 1 ? `Continue p.${state.currentPage}` : "Start reading"}
                  </Button>
                ) : (
                  <Button size="sm" variant="secondary" disabled className="gap-1.5">
                    <FileText className="w-3.5 h-3.5" />
                    No in-browser reader for .{book.format}
                  </Button>
                )}
                <a href={`${fileUrl(book)}&download=1`} download>
                  <Button size="sm" variant="outline" className="gap-1.5">
                    <Download className="w-3.5 h-3.5" />
                    Download
                  </Button>
                </a>
                <StatusPicker
                  value={state?.status ?? "none"}
                  onChange={(v) => updateField({ status: v })}
                />
                <FavoriteToggle
                  active={!!state?.favorite}
                  onChange={(v) => updateField({ favorite: v })}
                />
              </div>
            </div>

            <Button
              variant="ghost"
              size="icon"
              onClick={() => onOpenChange(false)}
              className="absolute top-3 right-3"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>

          <div className="px-5 pb-5 space-y-3">
            {state?.currentPage && pageCount ? (
              <Section title="Progress" icon={BookOpen}>
                <div className="space-y-1.5">
                  <div className="h-1.5 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                    <div
                      className="h-full bg-emerald-500 rounded-full"
                      style={{ width: `${Math.min(100, (state.currentPage / pageCount) * 100)}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-500 tabular-nums">
                    <span>Page {state.currentPage} of {pageCount}</span>
                    <button
                      className="hover:text-emerald-600 underline-offset-2 hover:underline"
                      onClick={() => updateField({ currentPage: Math.max(1, state.currentPage! - 10), status: "reading", lastReadAt: Date.now() })}
                    >
                      −10 pages
                    </button>
                    <button
                      className="hover:text-emerald-600 underline-offset-2 hover:underline"
                      onClick={() => {
                        const next = Math.min(pageCount, state.currentPage! + 10)
                        updateField({
                          currentPage: next,
                          status: next >= pageCount ? "completed" : "reading",
                          lastReadAt: Date.now(),
                        })
                      }}
                    >
                      +10 pages
                    </button>
                    <button
                      className="hover:text-blue-600 underline-offset-2 hover:underline"
                      onClick={() =>
                        updateField(
                          state.status === "completed"
                            ? { status: "reading", finishedAt: undefined }
                            : { status: "completed", currentPage: pageCount, finishedAt: Date.now() }
                        )
                      }
                    >
                      {state.status === "completed" ? "Mark unfinished" : "Mark finished"}
                    </button>
                  </div>
                </div>
              </Section>
            ) : null}

            {/* Future feature slot: RAG / full-text retrieval over pages.
                A "Search inside this book" panel will mount here once the
                backend exposes a page index (see Backend/bookshelf.py notes). */}

            <Section title="Your rating" icon={Star}>
              <RatingPicker
                value={state?.rating ?? null}
                onChange={(v) => updateField({ rating: v })}
              />
            </Section>

            <Section title="Review" icon={BookOpen}>
              <Textarea
                value={state?.review ?? ""}
                onChange={(v) => updateField({ review: v })}
                placeholder="What did you think of this book?"
                rows={3}
              />
            </Section>

            <Section title="Notes" icon={Tag}>
              <Textarea
                value={state?.notes ?? ""}
                onChange={(v) => updateField({ notes: v })}
                placeholder="Key idea on p.42 — revisit chapter 3…"
                rows={4}
              />
            </Section>

            <Section title="Tags" icon={Tag}>
              <TagInput
                values={state?.tags ?? []}
                onChange={(v) => updateField({ tags: v })}
                placeholder="machine-learning, must-reread…"
              />
            </Section>

            <Section title="Shelf" icon={FolderInput}>
              <div className="flex items-center gap-2">
                <span className="text-sm">{book.category || "All shelves (root)"}</span>
                <Button size="sm" variant="outline" onClick={() => setShelfPickerOpen(true)}>Change shelf</Button>
              </div>
              {shelfPickerOpen && <BookShelfPicker book={book} shelves={shelves} onBeforeMove={onBeforeMove}
                onCancel={() => setShelfPickerOpen(false)} onMoved={() => {
                  setShelfPickerOpen(false); onRefresh?.(); onOpenChange(false)
                }} onCreated={() => onRefresh?.()} />}
            </Section>

            <Section title="Cover artwork" icon={Upload}>
              <CoverUploader bookId={book.id} hasArt={!!book.cover} variant="dropzone" onUploaded={() => {
                setCoverVersion(Date.now()); setCoverFailed(false); onRefresh?.()
              }} />
            </Section>
          </div>

          {/* The reader lives INSIDE DialogContent on purpose: Radix marks
              everything outside it as an outside interaction (closing the
              dialog + pointer-events: none), which made the overlay
              un-clickable. A fixed-position child still covers the
              viewport. */}
          {readerOpen && book.format === "pdf" && (
            <PdfReader
              bookId={book.id}
              title={book.title}
              url={fileUrl(book)}
              open={readerOpen}
              onOpenChange={setReaderOpen}
              initialPage={resumePage}
              initialPageCount={pageCount}
              onProgress={handleReaderProgress}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

// ----------------- Sub-components -----------------

function Section({
  title,
  icon: Icon,
  children,
}: {
  title: string
  icon: React.ComponentType<{ className?: string }>
  children: React.ReactNode
}) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
        <Icon className="w-3.5 h-3.5" />
        {title}
      </h3>
      {children}
    </section>
  )
}

function Textarea({
  value,
  onChange,
  placeholder,
  rows = 3,
}: {
  value: string
  onChange: (v: string) => void
  placeholder?: string
  rows?: number
}) {
  return (
    <textarea
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      rows={rows}
      className="w-full rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 resize-y"
    />
  )
}

function TagInput({
  values,
  onChange,
  placeholder,
}: {
  values: string[]
  onChange: (v: string[]) => void
  placeholder?: string
}) {
  const [draft, setDraft] = useState("")
  function commit() {
    const next = [...values]
    for (const tag of draft.split(",").map((part) => part.trim()).filter(Boolean)) {
      if (!next.includes(tag)) next.push(tag)
    }
    if (next.length !== values.length) onChange(next)
    setDraft("")
  }
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1.5">
        {values.length === 0 && (
          <span className="text-xs text-zinc-400">No tags yet</span>
        )}
        {values.map((t) => (
          <Badge key={t} variant="secondary" className="gap-1 pr-1">
            {t}
            <button
              onClick={() => onChange(values.filter((x) => x !== t))}
              className="ml-0.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
              aria-label={`Remove ${t}`}
            >
              <X className="w-3 h-3" />
            </button>
          </Badge>
        ))}
      </div>
      <div className="flex gap-1.5">
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault()
              commit()
            } else if (e.key === "Backspace" && !draft && values.length) {
              onChange(values.slice(0, -1))
            }
          }}
          placeholder={placeholder}
          className="h-7 text-xs"
        />
        <Button size="sm" variant="outline" onClick={commit} className="h-7 px-2" aria-label="Add tag">
          <Check className="w-3 h-3" />
        </Button>
      </div>
    </div>
  )
}

function RatingPicker({
  value,
  onChange,
}: {
  value: number | null | undefined
  onChange: (v: number | null) => void
}) {
  const stars = useMemo(() => Array.from({ length: 10 }, (_, i) => i + 1), [])
  const [hover, setHover] = useState<number | null>(null)
  const display = hover ?? value ?? 0
  return (
    <div className="flex items-center gap-2">
      <div className="flex">
        {stars.map((s) => {
          const filled = display >= s
          return (
            <button
              key={s}
              onMouseEnter={() => setHover(s)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onChange(value === s ? null : s)}
              className="p-0.5"
              aria-label={`${s} out of 10`}
            >
              <Star
                className={cn(
                  "w-4 h-4 transition-colors",
                  filled
                    ? "fill-amber-400 text-amber-400"
                    : "text-zinc-300 dark:text-zinc-700"
                )}
              />
            </button>
          )
        })}
      </div>
      <span className="text-xs tabular-nums text-zinc-500 w-10 text-right">
        {value != null ? `${value.toFixed(1)}/10` : "—"}
      </span>
      {value != null && (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => onChange(null)}
          className="text-zinc-500"
        >
          Clear
        </Button>
      )}
    </div>
  )
}

function FavoriteToggle({
  active,
  onChange,
}: {
  active: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <Button
      variant="outline"
      size="icon"
      onClick={() => onChange(!active)}
      aria-label={active ? "Unfavorite" : "Favorite"}
      className={cn(active && "text-rose-500 border-rose-300 dark:border-rose-800")}
    >
      <Heart className={cn("w-4 h-4", active && "fill-current")} />
    </Button>
  )
}

function StatusPicker({
  value,
  onChange,
}: {
  value: ReadStatus
  onChange: (v: ReadStatus) => void
}) {
  const Icon = STATUS_ICON[value]
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="gap-1.5 h-8">
          <Icon className="w-3.5 h-3.5" />
          {STATUS_LABEL[value]}
          <ChevronDown className="w-3 h-3 opacity-70" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuLabel className="text-xs">Reading status</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {STATUS_OPTIONS.map((opt) => {
          const I = STATUS_ICON[opt]
          return (
            <DropdownMenuItem
              key={opt}
              onSelect={() => onChange(opt)}
              className={cn(value === opt && "text-primary")}
            >
              <I className="w-3.5 h-3.5" />
              {STATUS_LABEL[opt]}
              {value === opt && <Check className="w-3 h-3 ml-auto" />}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function CoverUploader({
  bookId,
  hasArt,
  onUploaded,
  variant = "overlay",
}: {
  bookId: string
  hasArt: boolean
  onUploaded?: () => void
  variant?: "overlay" | "dropzone"
}) {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)

  async function handleFile(file: File) {
    setError(null)
    setBusy(true)
    try {
      const fd = new FormData()
      fd.set("file", file)
      const res = await fetch(
        apiUrl(`/api/bookshelf/cover/${encodeURIComponent(bookId)}`, { absolute: true }),
        { method: "POST", body: fd }
      )
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data.error || `Upload failed (${res.status})`)
      }
      onUploaded?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed")
    } finally {
      setBusy(false)
      if (inputRef.current) inputRef.current.value = ""
    }
  }

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void handleFile(file)
        }}
      />
      {variant === "dropzone" ? <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }}
        onDrop={(e) => {
          e.preventDefault(); setDragging(false)
          if (!busy && e.dataTransfer.files[0]) void handleFile(e.dataTransfer.files[0])
        }}
        className={cn("rounded-lg border border-dashed p-4 flex flex-col items-center gap-2 text-center",
          dragging ? "border-emerald-500 bg-emerald-500/10" : "border-zinc-300 dark:border-zinc-700")}>
        <ImagePlus className="size-5 text-zinc-500" />
        <p className="text-xs text-zinc-500">Drop a JPEG, PNG or WebP cover here, up to 20 MB.</p>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? "Uploading…" : hasArt ? "Replace cover" : "Upload cover"}
        </Button>
        {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      </div> : <button
        type="button"
        onClick={() => inputRef.current?.click()}
        disabled={busy}
        aria-label={hasArt ? "Replace cover" : "Upload cover"}
        title={error ?? (hasArt ? "Replace cover" : "Upload cover")}
        className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1 bg-black/0 hover:bg-black/45 text-white opacity-0 hover:opacity-100 focus-visible:opacity-100 transition-opacity disabled:opacity-50 group-hover:opacity-100"
      >
        {busy ? (
          <Loader2 className="w-5 h-5 animate-spin" />
        ) : (
          <Upload className="w-5 h-5" />
        )}
        <span className="text-[10px] font-medium">
          {hasArt ? "Replace" : "Add cover"}
        </span>
      </button>}
    </>
  )
}

function BookShelfPicker({ book, shelves, onCancel, onMoved, onCreated, onBeforeMove }: {
  book: BookItem; shelves: string[]; onCancel: () => void; onMoved: () => void; onCreated: () => void
  onBeforeMove?: () => Promise<void>
}) {
  const [target, setTarget] = useState(book.category || "")
  const [extraShelves, setExtraShelves] = useState<string[]>([])
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function create() {
    if (!name.trim() || busy) return
    setBusy(true); setError("")
    try {
      const res = await fetch("/api/bookshelf/folders", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path: name.trim() }) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Could not create shelf")
      setExtraShelves((prev) => [...prev, data.path]); setTarget(data.path); setName(""); onCreated()
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create shelf") }
    finally { setBusy(false) }
  }
  async function move() {
    setBusy(true); setError("")
    try {
      await onBeforeMove?.()
      const res = await fetch("/api/bookshelf/books/move", { method: "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: book.id, target }) })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Could not move book")
      onMoved()
    } catch (e) { setError(e instanceof Error ? e.message : "Could not move book") }
    finally { setBusy(false) }
  }
  return <div className="space-y-2 rounded-lg border border-zinc-300 dark:border-zinc-700 p-3">
    <label className="block text-xs">Destination shelf
      <select className="mt-1 block w-full rounded border bg-transparent p-2 text-sm" value={target}
        onChange={(e) => setTarget(e.target.value)}>
        <option value="">All shelves (root)</option>
        {[...new Set([...shelves, ...extraShelves, ...(book.category ? [book.category] : [])])].sort()
          .map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
    </label>
    <div className="flex gap-2">
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New shelf or parent/child" />
      <Button size="sm" variant="outline" disabled={busy || !name.trim()} onClick={() => void create()}>Create</Button>
    </div>
    {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
    <div className="flex gap-2">
      <Button size="sm" disabled={busy || target === (book.category || "")} onClick={() => void move()}>Move book</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
    </div>
  </div>
}
