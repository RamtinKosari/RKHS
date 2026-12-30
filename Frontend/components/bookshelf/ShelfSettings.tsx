"use client"

// Per-shelf settings dialog: rename, photo, tags, todo list, notes,
// delete (empty shelves only). Metadata is stored server-side via
// /api/bookshelf/shelf-meta; the photo under /shelf-photo.

import { useCallback, useEffect, useRef, useState } from "react"
import {
  X,
  Check,
  ImagePlus,
  Trash2,
  Loader2,
  Upload,
  Plus,
  ListTodo,
  StickyNote,
  Type,
  Tag as TagIcon,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { apiUrl } from "@/lib/api"

import type { ShelfMeta, TodoItem } from "@/lib/bookshelf-types"

export function shelfPhotoUrl(path: string[], version?: number | null): string {
  const params = new URLSearchParams({ path: path.join("/") })
  if (version) params.set("v", String(version))
  return `/api/bookshelf/shelf-photo?${params.toString()}`
}

export interface ShelfSettingsProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** [] == the bookshelf root (rename/delete disabled there). */
  path: string[]
  name: string
  meta: ShelfMeta
  onMetaChange: (patch: Partial<ShelfMeta>) => void
  onRename: (newName: string) => Promise<string | null>
  onDelete: () => Promise<string | null>
}

export default function ShelfSettings({
  open,
  onOpenChange,
  path,
  name,
  meta,
  onMetaChange,
  onRename,
  onDelete,
}: ShelfSettingsProps) {
  const isRoot = path.length === 0
  const [draftName, setDraftName] = useState(name)
  const [draftNotes, setDraftNotes] = useState(meta.notes ?? "")
  const [tagDraft, setTagDraft] = useState("")
  const [todoDraft, setTodoDraft] = useState("")
  const [busy, setBusy] = useState<"photo" | "rename" | "delete" | null>(null)
  const [error, setError] = useState<string | null>(null)
  const photoInputRef = useRef<HTMLInputElement | null>(null)

  // Re-sync drafts when a different shelf opens.
  const pathKey = path.join("/")
  useEffect(() => {
    if (!open) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraftName(name)
    setDraftNotes(meta.notes ?? "")
    setTagDraft("")
    setTodoDraft("")
    setError(null)
  }, [open, pathKey, name, meta.notes])

  const handleUploadPhoto = useCallback(
    async (file: File) => {
      setError(null)
      setBusy("photo")
      try {
        const fd = new FormData()
        fd.set("path", path.join("/"))
        fd.set("file", file)
        const res = await fetch(apiUrl("/api/bookshelf/shelf-photo", { absolute: true }), { method: "POST", body: fd })
        if (!res.ok) {
          const d = await res.json().catch(() => ({}))
          throw new Error(d.error || `Upload failed (${res.status})`)
        }
        onMetaChange({ photo: true })
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed")
      } finally {
        setBusy(null)
        if (photoInputRef.current) photoInputRef.current.value = ""
      }
    },
    [path, onMetaChange]
  )

  const handleRemovePhoto = useCallback(async () => {
    setError(null)
    setBusy("photo")
    try {
      const res = await fetch(
        `/api/bookshelf/shelf-photo?path=${encodeURIComponent(path.join("/"))}`,
        { method: "DELETE" }
      )
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || `Delete failed (${res.status})`)
      }
      onMetaChange({ photo: false })
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed")
    } finally {
      setBusy(null)
    }
  }, [path, onMetaChange])

  const handleRename = useCallback(async () => {
    const trimmed = draftName.trim()
    if (!trimmed || trimmed === name) return
    setError(null)
    setBusy("rename")
    try {
      const err = await onRename(trimmed)
      if (err) throw new Error(err)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rename failed")
    } finally {
      setBusy(null)
    }
  }, [draftName, name, onRename])

  const handleDelete = useCallback(async () => {
    if (!window.confirm(`Delete the shelf “${name}”? Only empty shelves can be deleted.`)) return
    setError(null)
    setBusy("delete")
    try {
      const err = await onDelete()
      if (err) throw new Error(err)
      onOpenChange(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed")
    } finally {
      setBusy(null)
    }
  }, [name, onDelete, onOpenChange])

  const tags = meta.tags ?? []
  const todos = meta.todos ?? []

  function commitTag() {
    const t = tagDraft.trim()
    if (!t || tags.includes(t)) {
      setTagDraft("")
      return
    }
    onMetaChange({ tags: [...tags, t] })
    setTagDraft("")
  }

  function addTodo() {
    const text = todoDraft.trim()
    if (!text) return
    const item: TodoItem = {
      id: `t${Date.now()}${Math.random().toString(36).slice(2, 5)}`,
      text,
      done: false,
    }
    onMetaChange({ todos: [...todos, item] })
    setTodoDraft("")
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[min(96vw,560px)] sm:max-w-xl p-0 overflow-hidden bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-50 max-h-[92vh] overflow-y-auto">
        <DialogTitle className="sr-only">Shelf settings</DialogTitle>

        {/* Photo banner */}
        <div className="relative h-36 bg-gradient-to-br from-zinc-200 to-zinc-300 dark:from-zinc-800 dark:to-zinc-900 group/photo shrink-0">
          {meta.photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={meta.updatedAt ?? 0}
              src={shelfPhotoUrl(path, meta.updatedAt)}
              alt={`${name} shelf`}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center gap-1.5 text-xs text-zinc-500">
              <ImagePlus className="w-4 h-4" />
              No photo yet
            </div>
          )}
          <div className="absolute inset-x-0 top-0 p-3 flex items-start justify-between">
            <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md bg-black/50 backdrop-blur-sm text-[11px] font-medium text-white max-w-[70%]">
              <Type className="w-3 h-3 shrink-0" />
              <span className="truncate">{isRoot ? "All shelves" : name}</span>
            </div>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => onOpenChange(false)}
              className="bg-black/45 text-white hover:bg-black/65 hover:text-white"
              aria-label="Close settings"
            >
              <X className="w-4 h-4" />
            </Button>
          </div>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) void handleUploadPhoto(file)
            }}
          />
          <div className="absolute bottom-2 right-2 flex items-center gap-1.5 opacity-0 group-hover/photo:opacity-100 focus-within:opacity-100 transition-opacity">
            <Button
              size="xs"
              variant="secondary"
              onClick={() => photoInputRef.current?.click()}
              disabled={busy === "photo"}
              className="gap-1"
            >
              {busy === "photo" ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Upload className="w-3 h-3" />
              )}
              {meta.photo ? "Replace photo" : "Add photo"}
            </Button>
            {meta.photo && (
              <Button
                size="icon-xs"
                variant="secondary"
                onClick={() => void handleRemovePhoto()}
                disabled={busy === "photo"}
                aria-label="Remove photo"
                className="text-white hover:text-rose-300"
              >
                <Trash2 className="w-3 h-3" />
              </Button>
            )}
          </div>
        </div>

        <div className="px-5 py-4 space-y-4">
          {error && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">{error}</p>
          )}

          {/* Rename */}
          {!isRoot && (
            <Section icon={Type} title="Shelf name">
              <div className="flex gap-1.5">
                <Input
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleRename()
                  }}
                  className="h-8 text-sm"
                  placeholder="Shelf name"
                />
                <Button
                  size="sm"
                  onClick={() => void handleRename()}
                  disabled={!draftName.trim() || draftName.trim() === name || busy === "rename"}
                  className="gap-1"
                >
                  {busy === "rename" ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                  Rename
                </Button>
              </div>
              <p className="text-[10px] text-zinc-500">
                Renames the folder on disk and keeps every book&apos;s rating, notes and progress.
              </p>
            </Section>
          )}

          {/* Tags */}
          <Section icon={TagIcon} title="Tags">
            <div className="space-y-1.5">
              <div className="flex flex-wrap gap-1.5 min-h-6">
                {tags.length === 0 && <span className="text-xs text-zinc-400">No tags yet</span>}
                {tags.map((t) => (
                  <Badge key={t} variant="secondary" className="gap-1 pr-1">
                    {t}
                    <button
                      onClick={() => onMetaChange({ tags: tags.filter((x) => x !== t) })}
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
                  value={tagDraft}
                  onChange={(e) => setTagDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault()
                      commitTag()
                    }
                  }}
                  placeholder="Add tag…"
                  className="h-7 text-xs"
                />
                <Button size="sm" variant="outline" onClick={commitTag} className="h-7 px-2">
                  <Plus className="w-3 h-3" />
                </Button>
              </div>
            </div>
          </Section>

          {/* Todos */}
          <Section icon={ListTodo} title="To-do list">
            <div className="space-y-1.5">
              {todos.length > 0 && (
                <ul className="space-y-1">
                  {todos.map((t) => (
                    <li key={t.id} className="flex items-center gap-2 group/todo">
                      <button
                        onClick={() =>
                          onMetaChange({
                            todos: todos.map((x) => (x.id === t.id ? { ...x, done: !x.done } : x)),
                          })
                        }
                        aria-label={t.done ? "Mark as not done" : "Mark as done"}
                        className={cn(
                          "w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors",
                          t.done
                            ? "bg-emerald-500 border-emerald-500 text-white"
                            : "border-zinc-300 dark:border-zinc-700 hover:border-emerald-400"
                        )}
                      >
                        {t.done && <Check className="w-3 h-3" />}
                      </button>
                      <span
                        className={cn(
                          "flex-1 text-xs",
                          t.done && "line-through text-zinc-400 dark:text-zinc-600"
                        )}
                      >
                        {t.text}
                      </span>
                      <button
                        onClick={() => onMetaChange({ todos: todos.filter((x) => x.id !== t.id) })}
                        className="text-zinc-400 hover:text-rose-500 opacity-0 group-hover/todo:opacity-100 transition-opacity"
                        aria-label={`Remove "${t.text}"`}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex gap-1.5">
                <Input
                  value={todoDraft}
                  onChange={(e) => setTodoDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      addTodo()
                    }
                  }}
                  placeholder="Add an item…"
                  className="h-7 text-xs"
                />
                <Button size="sm" variant="outline" onClick={addTodo} className="h-7 px-2" disabled={!todoDraft.trim()}>
                  <Plus className="w-3 h-3" />
                </Button>
              </div>
            </div>
          </Section>

          {/* Notes */}
          <Section icon={StickyNote} title="Notes">
            <textarea
              value={draftNotes}
              onChange={(e) => setDraftNotes(e.target.value)}
              onBlur={() => {
                if ((meta.notes ?? "") !== draftNotes) onMetaChange({ notes: draftNotes })
              }}
              placeholder="Plans for this shelf — reading order, goals…"
              rows={4}
              className="w-full rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-zinc-400 resize-y"
            />
          </Section>

          {/* Danger zone */}
          {!isRoot && (
            <Section icon={Trash2} title="Danger zone">
              <Button
                variant="destructive"
                size="sm"
                onClick={() => void handleDelete()}
                disabled={busy === "delete"}
                className="gap-1.5"
              >
                {busy === "delete" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                Delete this shelf
              </Button>
              <p className="text-[10px] text-zinc-500">
                Only empty shelves can be deleted — remove its books and sub-shelves first.
              </p>
            </Section>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-medium uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
        <Icon className="w-3.5 h-3.5" />
        {title}
      </h3>
      {children}
    </section>
  )
}
