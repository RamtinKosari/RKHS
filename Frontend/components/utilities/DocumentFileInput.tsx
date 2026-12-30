"use client"

import { useEffect, useRef, useState } from "react"
import { Folder, HardDrive, Upload, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { checkResponse, errorMessage } from "@/lib/utilities-documents"
import { cn } from "@/lib/utils"

type StorageEntry = { name: string; path: string; type: string; locked?: boolean }

function matches(name: string, accept: string) {
  return accept.split(",").some((ext) => name.toLowerCase().endsWith(ext.trim().toLowerCase()))
}

export default function DocumentFileInput({ files, onChange, accept, multiple = false }: {
  files: File[]; onChange: (files: File[]) => void; accept: string; multiple?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [storageOpen, setStorageOpen] = useState(false)
  const [error, setError] = useState("")
  function add(incoming: File[]) {
    setError("")
    if (incoming.some((f) => !matches(f.name, accept))) {
      setError("Choose files in one of the supported formats.")
      return
    }
    const next = multiple ? [...files, ...incoming] : incoming.slice(0, 1)
    if (next.length > 20 || next.reduce((n, f) => n + f.size, 0) > 40 * 1024 * 1024) {
      setError("Choose up to 20 files, totaling 40 MB or less.")
      return
    }
    onChange(next)
  }
  return <div className="space-y-2">
    <div className={cn("rounded-xl border border-dashed p-5 text-center space-y-3", dragging && "border-emerald-500 bg-emerald-500/10")}
      onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false) }}
      onDrop={(e) => { e.preventDefault(); setDragging(false); add(Array.from(e.dataTransfer.files)) }}>
      <Upload className="mx-auto size-5 text-zinc-500" />
      <p className="text-sm">Drop {multiple ? "files" : "a file"} here</p>
      <p className="text-xs text-zinc-500">{accept.replaceAll(",", " · ")} · 40 MB total</p>
      <div className="flex flex-wrap justify-center gap-2">
        <input ref={input} type="file" accept={accept} multiple={multiple} className="hidden"
          onChange={(e) => { if (e.target.files) add(Array.from(e.target.files)); e.target.value = "" }} />
        <Button variant="outline" size="sm" onClick={() => input.current?.click()}><Upload /> Browse files</Button>
        <Button variant="outline" size="sm" onClick={() => setStorageOpen(true)}><HardDrive /> Storage</Button>
      </div>
    </div>
    {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
    {files.map((file, i) => <div key={i} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-sm">
      <span className="truncate">{file.name}</span>
      <Button size="icon-xs" variant="ghost" aria-label={`Remove ${file.name}`} onClick={() => onChange(files.filter((_, n) => n !== i))}><X /></Button>
    </div>)}
    {storageOpen && <StoragePicker accept={accept} multiple={multiple} onClose={() => setStorageOpen(false)}
      onChoose={(chosen) => { add(chosen); setStorageOpen(false) }} />}
  </div>
}

function StoragePicker({ accept, multiple, onClose, onChoose }: {
  accept: string; multiple: boolean; onClose: () => void; onChoose: (files: File[]) => void
}) {
  const [path, setPath] = useState("")
  const [entries, setEntries] = useState<StorageEntry[]>([])
  const [chosen, setChosen] = useState<StorageEntry[]>([])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let cancelled = false
    fetch(`/api/files?path=${encodeURIComponent(path)}`).then(checkResponse).then((r) => r.json()).then((data) => {
      if (!cancelled) setEntries(data.items ?? [])
    }).catch((e) => { if (!cancelled) setError(errorMessage(e)) })
    return () => { cancelled = true }
  }, [path])
  function navigate(next: string) { setEntries([]); setError(""); setPath(next) }
  async function finish() {
    setBusy(true); setError("")
    try {
      const files = await Promise.all(chosen.map(async (entry) => {
        const response = await checkResponse(await fetch(`/api/download?path=${encodeURIComponent(entry.path)}`))
        const blob = await response.blob()
        return new File([blob], entry.name, { type: blob.type })
      }))
      onChoose(files)
    } catch (e) { setError(errorMessage(e)) }
    finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
    <DialogContent className="sm:max-w-lg">
      <DialogTitle>Choose from Storage</DialogTitle>
      <div className="flex flex-wrap gap-1 text-xs">
        <Button size="xs" variant="outline" onClick={() => navigate("")}>Root</Button>
        {path.split("/").filter(Boolean).map((part, i, parts) => <Button key={i} size="xs" variant="ghost"
          onClick={() => navigate(parts.slice(0, i + 1).join("/"))}>{part}</Button>)}
      </div>
      <div className="max-h-72 overflow-y-auto space-y-1">
        {entries.filter((e) => e.type === "folder" || matches(e.name, accept)).map((entry) => {
          const selected = chosen.some((c) => c.path === entry.path)
          return <button key={entry.path} disabled={entry.locked}
            className={cn("w-full rounded-md px-2 py-2 text-left text-sm hover:bg-zinc-100 dark:hover:bg-zinc-800", selected && "bg-emerald-500/15")}
            onClick={() => entry.type === "folder" ? navigate(entry.path) : setChosen((prev) =>
              selected ? prev.filter((c) => c.path !== entry.path) : multiple ? [...prev, entry] : [entry])}>
            {entry.type === "folder" && <Folder className="inline size-4 mr-2" />}{entry.name}{entry.locked ? " (locked)" : ""}
          </button>
        })}
        {!entries.some((e) => e.type === "folder" || matches(e.name, accept)) && <p className="text-xs text-zinc-500 p-2">No matching files.</p>}
      </div>
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      <Button disabled={!chosen.length || busy} onClick={() => void finish()}>{busy ? "Loading…" : `Use selected (${chosen.length})`}</Button>
    </DialogContent>
  </Dialog>
}
