"use client"

import { useMemo, useState } from "react"
import {
  BookOpen,
  Star,
  Heart,
  CheckCircle2,
  BookmarkPlus,
  BookMarked,
  XCircle,
  FileText,
  MoreVertical,
  Copy,
  FolderInput,
  FolderUp,
  Trash2,
} from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"

import type { BookItem, BookState } from "@/lib/bookshelf-types"
import { progressPercent } from "@/lib/bookshelf-storage"

export function coverUrl(book: BookItem, version?: number | null): string | null {
  if (!book.cover) return null
  const params = new URLSearchParams({ name: book.cover })
  if (version) params.set("v", String(version))
  return `/api/bookshelf/cover/${encodeURIComponent(book.id)}?${params.toString()}`
}

/** Last segment of a nested shelf path ("Educational/ML" → "ML"). */
export function shelfTail(category: string): string {
  if (!category) return "Books"
  const parts = category.split("/")
  return parts[parts.length - 1] || "Books"
}

export function fileUrl(book: BookItem): string {
  return `/api/bookshelf/file/${encodeURIComponent(book.id)}?file=${encodeURIComponent(book.path)}`
}

function FormatIcon({ format, className }: { format: BookItem["format"]; className?: string }) {
  if (format === "epub") return <BookMarked className={className} />
  return <FileText className={className} />
}

const FORMAT_LABEL: Record<BookItem["format"], string> = {
  pdf: "PDF",
  epub: "EPUB",
  other: "Book",
}

function BookKebabMenu({ book, menu }: { book: BookItem; menu: BookCardMenu }) {
  const category = book.category || ""
  const otherShelves = menu.shelves.filter((s) => s !== category)
  const parentPath = category.includes("/") ? category.slice(0, category.lastIndexOf("/")) : ""
  const canMoveOut = category !== ""
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          aria-label={`Actions for ${book.title}`}
          title="Actions"
          className={cn(
            "z-20 inline-flex items-center justify-center w-6 h-6 rounded-md",
            "bg-black/60 text-white hover:bg-black/80 backdrop-blur-sm transition-opacity",
            "opacity-0 group-hover/card:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          )}
        >
          <MoreVertical className="w-3.5 h-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44" onClick={(e) => e.stopPropagation()}>
        <DropdownMenuLabel className="text-xs truncate max-w-48">
          {book.title}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={otherShelves.length === 0}>
            <Copy className="w-3.5 h-3.5 mr-2" />
            Copy to shelf…
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-64 overflow-y-auto">
            {otherShelves.length === 0 && (
              <div className="px-2 py-1.5 text-xs text-zinc-500">No other shelves</div>
            )}
            {otherShelves.map((s) => (
              <DropdownMenuItem key={s} onSelect={() => menu.onCopy(s)}>
                {shelfTail(s)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        {canMoveOut && (
          <DropdownMenuItem onSelect={() => menu.onMove(parentPath)}>
            <FolderUp className="w-3.5 h-3.5 mr-2" />
            Move out
            <span className="ml-auto text-[10px] text-zinc-500">
              → {parentPath ? shelfTail(parentPath) : "root"}
            </span>
          </DropdownMenuItem>
        )}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger disabled={otherShelves.length === 0}>
            <FolderInput className="w-3.5 h-3.5 mr-2" />
            Move to shelf…
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="max-h-64 overflow-y-auto">
            {otherShelves.length === 0 && (
              <div className="px-2 py-1.5 text-xs text-zinc-500">No other shelves</div>
            )}
            {otherShelves.map((s) => (
              <DropdownMenuItem key={s} onSelect={() => menu.onMove(s)}>
                {shelfTail(s)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => menu.onDelete()}>
          <Trash2 className="w-3.5 h-3.5 mr-2" />
          Delete from disk…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function statusBadge(state?: BookState) {
  if (!state) return null
  if (state.favorite) {
    return { icon: Heart, label: "Favorite", className: "bg-rose-500/90 text-white" }
  }
  switch (state.status) {
    case "reading":
      return { icon: BookOpen, label: "Reading", className: "bg-emerald-500/90 text-white" }
    case "completed":
      return { icon: CheckCircle2, label: "Finished", className: "bg-blue-500/90 text-white" }
    case "dropped":
      return { icon: XCircle, label: "Dropped", className: "bg-zinc-700/90 text-white" }
    case "plan":
      return { icon: BookmarkPlus, label: "To read", className: "bg-amber-500/90 text-white" }
    default:
      return null
  }
}

export interface BookCardMenu {
  /** All shelf paths for the copy/move submenus. */
  shelves: string[]
  onCopy: (target: string) => void
  onMove: (target: string) => void
  onDelete: () => void
}

export interface BookCardProps {
  book: BookItem
  state?: BookState
  onOpen?: () => void
  onRead?: () => void
  variant?: "grid" | "list"
  /** Fixed pixel width for shelf mode (spines stand side by side). */
  fixedWidth?: number
  /** Copy/move/delete menu (omit to hide the kebab). */
  menu?: BookCardMenu
  className?: string
}

export default function BookCard({
  book,
  state,
  onOpen,
  onRead,
  variant = "grid",
  fixedWidth,
  menu,
  className,
}: BookCardProps) {
  const cover = useMemo(() => coverUrl(book), [book])
  const badge = useMemo(() => statusBadge(state), [state])
  const progress = useMemo(() => progressPercent(state), [state])

  const [imgFailed, setImgFailed] = useState(false)
  const showCover = cover && !imgFailed

  if (variant === "list") {
    return (
      <div
        role="button"
        tabIndex={0}
        onClick={onOpen}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault()
            onOpen?.()
          }
        }}
        className={cn(
          "w-full text-left flex items-center gap-3 p-2.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800/60 transition-colors group cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-zinc-400",
          className
        )}
      >
        <div className="relative w-12 h-16 shrink-0 rounded-md overflow-hidden bg-zinc-100 dark:bg-zinc-900">
          {showCover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={cover}
              alt={book.title}
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center">
              <FormatIcon format={book.format} className="w-4 h-4 text-zinc-400" />
            </div>
          )}
          {progress !== null && (
            <div className="absolute bottom-0 inset-x-0 h-0.5 bg-white/30">
              <div className="h-full bg-emerald-400" style={{ width: `${progress}%` }} />
            </div>
          )}
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">{book.title}</p>
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 truncate flex items-center gap-1.5">
            <FormatIcon format={book.format} className="w-3 h-3" />
            <span>{FORMAT_LABEL[book.format]}</span>
            <span>· {shelfTail(book.category)}</span>
            {book.author ? <span>· {book.author}</span> : null}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {typeof state?.currentPage === "number" && !!book.pageCount && state.currentPage > 1 && state.status !== "completed" && (
            <span className="text-[11px] tabular-nums text-zinc-500">
              p.{state.currentPage}/{book.pageCount}
            </span>
          )}
          {typeof state?.rating === "number" && (
            <span className="inline-flex items-center gap-0.5 text-[11px] text-amber-500">
              <Star className="w-3 h-3 fill-current" />
              {state.rating.toFixed(1)}
            </span>
          )}
          {onRead && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={(e) => {
                e.stopPropagation()
                onRead()
              }}
              className="opacity-0 group-hover:opacity-100 transition-opacity"
              aria-label="Read"
            >
              <BookOpen className="w-3.5 h-3.5" />
            </Button>
          )}
          {menu && (
            <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
              <BookKebabMenu
                book={book}
                menu={{
                  ...menu,
                  onDelete: () => {
                    if (window.confirm(`Delete “${book.title}” permanently from disk?`)) menu.onDelete()
                  },
                }}
              />
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      onClick={onOpen}
      className={cn(
        "group/card relative cursor-pointer rounded-xl overflow-hidden bg-zinc-100 dark:bg-zinc-900 ring-1 ring-zinc-200 dark:ring-zinc-800 hover:ring-zinc-300 dark:hover:ring-zinc-700 shadow-md shadow-black/10 dark:shadow-black/40 hover:shadow-xl hover:shadow-black/20 dark:hover:shadow-black/60 transition-all",
        className
      )}
      style={fixedWidth ? { width: fixedWidth } : undefined}
    >
      <div className="relative aspect-[2/3] overflow-hidden">
        {showCover ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={cover}
            alt={book.title}
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover transition-transform duration-500 group-hover/card:scale-105"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-zinc-200 to-zinc-300 dark:from-zinc-800 dark:to-zinc-900 text-zinc-500 p-2 text-center">
            <FormatIcon format={book.format} className="w-9 h-9 mb-2" />
            <span className="text-[11px] font-medium leading-snug line-clamp-4 text-zinc-600 dark:text-zinc-300">
              {book.title}
            </span>
            <span className="text-[9px] uppercase tracking-wider text-zinc-400 mt-1.5">
              {FORMAT_LABEL[book.format]}
            </span>
          </div>
        )}

        {/* Top-left format badge */}
        <div className="absolute top-2 left-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/60 backdrop-blur-sm text-[10px] font-medium text-white">
          <FormatIcon format={book.format} className="w-3 h-3" />
          {FORMAT_LABEL[book.format]}
        </div>

        {/* Top-right status badge */}
        {badge && (
          <div
            className={cn(
              "absolute top-2 right-2 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-medium",
              badge.className
            )}
          >
            <badge.icon className="w-3 h-3" />
            {badge.label}
          </div>
        )}

        {/* Hover overlay with read button */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/0 to-black/0 opacity-0 group-hover/card:opacity-100 transition-opacity duration-200">
          <div className="absolute inset-0 flex items-center justify-center">
            {onRead && (
              <button
                onClick={(e) => {
                  e.stopPropagation()
                  onRead()
                }}
                className="w-12 h-12 rounded-full bg-white/15 backdrop-blur-md border border-white/30 flex flex-col items-center justify-center text-white hover:bg-white/25 transition-colors"
                aria-label={`Read ${book.title}`}
              >
                <BookOpen className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* Bottom reading-progress bar */}
        {progress !== null && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-black/40">
            <div className="h-full bg-emerald-400" style={{ width: `${progress}%` }} />
          </div>
        )}

        {/* Kebab actions (hover) — AFTER the hover overlay so it paints and
            receives clicks on top of it */}
        {menu && (
          <div className="absolute top-8 right-1.5 z-10">
            <BookKebabMenu
              book={book}
              menu={{
                ...menu,
                onDelete: () => {
                  if (window.confirm(`Delete “${book.title}” permanently from disk?`)) menu.onDelete()
                },
              }}
            />
          </div>
        )}
      </div>

      <div className="p-2.5 space-y-1">
        <h3 className="text-[13px] font-medium text-zinc-900 dark:text-zinc-100 line-clamp-2 min-h-[2.1rem] leading-snug">
          {book.title}
        </h3>
        <div className="flex items-center gap-1.5 text-[10px] text-zinc-500 dark:text-zinc-400">
          {book.author ? (
            <span className="truncate">{book.author}</span>
          ) : (
            <span>{shelfTail(book.category)}</span>
          )}
          {book.year && <span className="text-zinc-300 dark:text-zinc-700">·</span>}
          {book.year && <span>{book.year}</span>}
        </div>
        <div className="flex items-center justify-between min-h-4">
          <span className="text-[10px] text-zinc-500 dark:text-zinc-400 truncate">
            {state?.status === "reading" && state?.currentPage
              ? `Page ${state.currentPage}${book.pageCount ? ` / ${book.pageCount}` : ""}`
              : ""}
          </span>
          {typeof state?.rating === "number" && (
            <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-500">
              <Star className="w-3 h-3 fill-current" />
              {state.rating.toFixed(1)}
            </span>
          )}
        </div>
      </div>
    </div>
  )
}
