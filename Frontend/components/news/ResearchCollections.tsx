"use client"

import { useCallback, useEffect, useState } from "react"
import { ExternalLink, FolderOpen, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { studioApi } from "@/lib/studio-api"
import type { ResearchCollection, ResearchKind } from "./ResearchCollectionPicker"

export default function ResearchCollections({ onOpen }: { onOpen: (id: string) => void }) {
  const [items, setItems] = useState<ResearchCollection[]>([])
  const [name, setName] = useState("")
  const [description, setDescription] = useState("")
  const [editing, setEditing] = useState<number | null>(null)
  const [links, setLinks] = useState<Record<number, { title: string; url: string }>>({})
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try { const r = await studioApi<{ items: ResearchCollection[] }>("news/research-collections"); setItems(r.items) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load collections") }
  }, [])
  useEffect(() => { const timer = window.setTimeout(() => { void load() }, 0); return () => window.clearTimeout(timer) }, [load])
  async function action(path: string, method: string, data?: unknown) {
    setBusy(true); setError("")
    try { await studioApi("news/research-collections" + path, method, data); await load(); return true }
    catch (e) { setError(e instanceof Error ? e.message : "Collection update failed"); return false }
    finally { setBusy(false) }
  }
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (await action(editing ? "/" + editing : "", editing ? "PUT" : "POST", { name, description })) {
      setName(""); setDescription(""); setEditing(null)
    }
  }
  async function addLink(id: number) {
    const link = links[id]
    if (link && await action("/" + id + "/items", "POST", { kind: "link", ref: link.url, title: link.title })) {
      setLinks(old => ({ ...old, [id]: { title: "", url: "" } }))
    }
  }
  async function removeItem(id: number, kind: ResearchKind, ref: string) {
    await action("/" + id + "/items", "DELETE", { kind, ref })
  }
  return <div className="space-y-4">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><FolderOpen className="size-5" /> Research Collections</h2>
      <p className="text-sm text-muted-foreground">Organize papers, models, experiments and links by research project.</p></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <form onSubmit={e => void save(e)} className="flex flex-wrap gap-2 rounded-xl border bg-card p-3">
      <Input required maxLength={150} className="flex-1" placeholder="Collection name" value={name} onChange={e => setName(e.target.value)} />
      <Input maxLength={3000} className="flex-1" placeholder="Description (optional)" value={description} onChange={e => setDescription(e.target.value)} />
      <Button type="submit" disabled={busy || !name.trim()}><Plus className="size-4" /> {editing ? "Save" : "Create"}</Button>
      {editing && <Button variant="ghost" type="button" onClick={() => { setEditing(null); setName(""); setDescription("") }}>Cancel</Button>}
    </form>
    {!items.length && <p className="text-sm text-muted-foreground">Create a collection or add an item from a paper, model or experiment.</p>}
    {items.map(c => <div key={c.id} className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-2"><div><h3 className="font-semibold">{c.name}</h3>
        {c.description && <p className="text-sm text-muted-foreground">{c.description}</p>}</div>
        <div className="flex gap-1"><Button size="sm" variant="outline" onClick={() => { setEditing(c.id); setName(c.name); setDescription(c.description) }}>Edit</Button>
          <Button size="icon-sm" variant="ghost" aria-label="Delete collection" disabled={busy} onClick={() => {
            if (window.confirm("Delete this collection and its item list?")) void action("/" + c.id, "DELETE")
          }}><Trash2 className="size-4" /></Button></div></div>
      {(c.items || []).map(i => <div key={i.kind + i.ref} className="flex items-center gap-2 rounded-lg border p-2 text-sm">
        <span className="rounded bg-secondary px-2 py-1 text-xs">{i.kind}</span>
        {i.kind === "article" ? <button className="flex-1 text-left hover:underline" onClick={() => onOpen(i.ref)}>{i.title}</button> :
          i.url ? <a className="flex flex-1 items-center gap-1 hover:underline" href={i.url} target="_blank" rel="noopener noreferrer">{i.title}<ExternalLink className="size-3" /></a> : <span className="flex-1">{i.title}</span>}
        <Button size="icon-sm" variant="ghost" aria-label="Remove item" disabled={busy} onClick={() => void removeItem(c.id, i.kind, i.ref)}><Trash2 className="size-4" /></Button>
      </div>)}
      <div className="flex flex-wrap gap-2">
        <Input className="flex-1" placeholder="Link title" value={links[c.id]?.title || ""} onChange={e => setLinks(old => ({ ...old, [c.id]: { url: old[c.id]?.url || "", title: e.target.value } }))} />
        <Input className="flex-1" placeholder="https://…" value={links[c.id]?.url || ""} onChange={e => setLinks(old => ({ ...old, [c.id]: { title: old[c.id]?.title || "", url: e.target.value } }))} />
        <Button size="sm" variant="outline" disabled={busy || !links[c.id]?.title || !links[c.id]?.url} onClick={() => void addLink(c.id)}>Add link</Button>
      </div>
    </div>)}
  </div>
}
