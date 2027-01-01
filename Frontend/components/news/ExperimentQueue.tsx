"use client"

import { useCallback, useEffect, useState } from "react"
import { ExternalLink, FlaskConical, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import ResearchCollectionPicker from "./ResearchCollectionPicker"
import { studioApi } from "@/lib/studio-api"

type Status = "queued" | "testing" | "completed" | "paused"
type Experiment = { id: number; name: string; url: string; status: Status; hardware: string; notes: string; results: string }
const blank: Omit<Experiment, "id"> = { name: "", url: "", status: "queued", hardware: "", notes: "", results: "" }
const statuses: Status[] = ["queued", "testing", "completed", "paused"]

export default function ExperimentQueue() {
  const [items, setItems] = useState<Experiment[]>([])
  const [edit, setEdit] = useState<(Omit<Experiment, "id"> & { id?: number }) | null>(null)
  const [filter, setFilter] = useState("all")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    try { const r = await studioApi<{ items: Experiment[] }>("news/experiments"); setItems(r.items) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load experiments") }
  }, [])
  useEffect(() => { const timer = window.setTimeout(() => { void load() }, 0); return () => window.clearTimeout(timer) }, [load])
  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (!edit) return
    setBusy(true); setError("")
    try {
      await studioApi("news/experiments" + (edit.id ? "/" + edit.id : ""), edit.id ? "PUT" : "POST", edit)
      setEdit(null); await load()
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save experiment") }
    finally { setBusy(false) }
  }
  async function remove(id: number) {
    if (!window.confirm("Delete this experiment and its results?")) return
    try { await studioApi("news/experiments/" + id, "DELETE"); await load() }
    catch (e) { setError(e instanceof Error ? e.message : "Could not delete experiment") }
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="flex items-center gap-2 text-lg font-semibold"><FlaskConical className="size-5" /> Experiment Queue</h2>
      <p className="text-sm text-muted-foreground">Plan model and paper experiments and record your results.</p></div>
      <Button onClick={() => { setError(""); setEdit({ ...blank }) }}><Plus className="size-4" /> New experiment</Button></div>
    <Select value={filter} onValueChange={setFilter}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
      <SelectItem value="all">All statuses</SelectItem>{statuses.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!items.filter(i => filter === "all" || i.status === filter).length && <p className="text-sm text-muted-foreground">No experiments in this view.</p>}
    {items.filter(i => filter === "all" || i.status === filter).map(i => <div key={i.id} className="space-y-2 rounded-xl border bg-card p-4">
      <div className="flex items-start justify-between gap-2"><strong>{i.name}</strong><span className="rounded-full bg-secondary px-2 py-1 text-xs">{i.status}</span></div>
      {i.url && <a className="flex items-center gap-1 text-sm hover:underline" href={i.url} target="_blank" rel="noopener noreferrer">Open source <ExternalLink className="size-3" /></a>}
      {i.hardware && <p className="text-sm text-muted-foreground">Hardware · {i.hardware}</p>}
      {i.notes && <p className="whitespace-pre-wrap text-sm">{i.notes}</p>}
      {i.results && <p className="whitespace-pre-wrap text-sm">Results · {i.results}</p>}
      <div className="flex flex-wrap gap-2"><ResearchCollectionPicker kind="experiment" reference={String(i.id)} /><Button size="sm" variant="outline" onClick={() => { setError(""); setEdit(i) }}>Edit</Button>
        <Button size="icon-sm" variant="ghost" aria-label="Delete experiment" onClick={() => void remove(i.id)}><Trash2 className="size-4" /></Button></div>
    </div>)}
    <Dialog open={!!edit} onOpenChange={v => { if (!v && !busy) setEdit(null) }}><DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader><DialogTitle>{edit?.id ? "Edit experiment" : "New experiment"}</DialogTitle></DialogHeader>
      {edit && <form onSubmit={e => void save(e)} className="grid gap-3">
        <label className="grid gap-1 text-sm">Name<Input required maxLength={500} value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
        <label className="grid gap-1 text-sm">Source URL<Input type="url" value={edit.url} onChange={e => setEdit({ ...edit, url: e.target.value })} /></label>
        <label className="grid gap-1 text-sm">Status<Select value={edit.status} onValueChange={v => setEdit({ ...edit, status: v as Status })}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{statuses.map(s => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent></Select></label>
        <label className="grid gap-1 text-sm">Hardware<Input maxLength={1000} placeholder="CPU, GPU, RAM…" value={edit.hardware} onChange={e => setEdit({ ...edit, hardware: e.target.value })} /></label>
        {(["notes", "results"] as const).map(k => <label key={k} className="grid gap-1 text-sm">{k === "notes" ? "Experiment notes" : "Results"}
          <textarea maxLength={30000} className="min-h-20 rounded-lg border bg-background p-2" value={edit[k]} onChange={e => setEdit({ ...edit, [k]: e.target.value })} /></label>)}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy}>Save experiment</Button>
      </form>}
    </DialogContent></Dialog>
  </div>
}
