"use client"

import { useState } from "react"
import { FolderPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { studioApi } from "@/lib/studio-api"

export type ResearchKind = "article" | "model" | "experiment" | "link"
export type ResearchCollection = { id: number; name: string; description: string; items?: { kind: ResearchKind; ref: string; title: string; url: string }[] }

export default function ResearchCollectionPicker({ kind, reference }: { kind: Exclude<ResearchKind, "link">; reference: string }) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ResearchCollection[]>([])
  const [selected, setSelected] = useState("")
  const [name, setName] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  async function show(v: boolean) {
    setOpen(v); setError(""); setName(""); setSelected("")
    if (!v) return
    try { const r = await studioApi<{ items: ResearchCollection[] }>("news/research-collections"); setItems(r.items) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load collections") }
  }
  async function create() {
    setBusy(true); setError("")
    try {
      const r = await studioApi<{ item: ResearchCollection }>("news/research-collections", "POST", { name })
      setItems(old => [...old, r.item]); setSelected(String(r.item.id)); setName("")
    } catch (e) { setError(e instanceof Error ? e.message : "Could not create collection") }
    finally { setBusy(false) }
  }
  async function add() {
    setBusy(true); setError("")
    try { await studioApi("news/research-collections/" + selected + "/items", "POST", { kind, ref: reference }); setOpen(false) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not add item") }
    finally { setBusy(false) }
  }
  return <Dialog open={open} onOpenChange={v => { if (!busy) void show(v) }}>
    <DialogTrigger asChild><Button size="sm" variant="outline"><FolderPlus className="size-4" /> Add to collection</Button></DialogTrigger>
    <DialogContent><DialogHeader><DialogTitle>Add to research collection</DialogTitle>
      <DialogDescription>Group papers, models and experiments around a project.</DialogDescription></DialogHeader>
      <div className="grid gap-3">
        {items.length > 0 && <Select value={selected} onValueChange={setSelected}><SelectTrigger><SelectValue placeholder="Choose collection" /></SelectTrigger>
          <SelectContent>{items.map(c => <SelectItem key={c.id} value={String(c.id)}>{c.name}</SelectItem>)}</SelectContent></Select>}
        <div className="flex gap-2"><Input placeholder="New collection name" maxLength={150} value={name} onChange={e => setName(e.target.value)} />
          <Button variant="outline" disabled={!name.trim() || busy} onClick={() => void create()}>Create</Button></div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button disabled={!selected || busy} onClick={() => void add()}>Add item</Button>
      </div>
    </DialogContent>
  </Dialog>
}
