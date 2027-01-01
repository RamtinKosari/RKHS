"use client"

import { useEffect, useState } from "react"
import { Cpu, ExternalLink, FlaskConical, RefreshCw, BellPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import ResearchCollectionPicker from "./ResearchCollectionPicker"
import { studioApi } from "@/lib/studio-api"

type Metadata = { task?: string; license?: string; gated?: boolean | string; downloads?: number; likes?: number; parameters?: number | null; formats?: Record<string, { files: number; bytes: number; complete: boolean }>; languages?: string[] | string }
type Model = { id: string; summary: string; metadata: Metadata; fetched: number }
function bytes(n: number) { return n >= 1e9 ? (n / 1e9).toFixed(2) + " GB" : (n / 1e6).toFixed(1) + " MB" }

export default function ModelExplorer() {
  const [models, setModels] = useState<Model[]>([])
  const [query, setQuery] = useState("")
  const [manual, setManual] = useState("")
  const [selected, setSelected] = useState<Model[]>([])
  const [busy, setBusy] = useState("")
  const [followed, setFollowed] = useState<string[]>([])
  const [queued, setQueued] = useState<string[]>([])
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      studioApi<{ items: Model[] }>("news/models?q=" + encodeURIComponent(query), "GET", undefined, controller.signal)
        .then(r => setModels(r.items)).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    }, 150)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [query])
  async function refresh(id: string) {
    setBusy(id); setError("")
    try {
      const result = await studioApi<{ id: string; metadata: Metadata }>("news/models/refresh", "POST", { id })
      setModels(old => {
        const exists = old.find(m => m.id === id)
        return exists ? old.map(m => m.id === id ? { ...m, metadata: result.metadata, fetched: Date.now() / 1000 } : m)
          : [{ id, metadata: result.metadata, fetched: Date.now() / 1000, summary: "" }, ...old]
      })
      if (manual === id) { setManual(""); setQuery("") }
    } catch (e) { setError(e instanceof Error ? e.message : "Metadata refresh failed") }
    finally { setBusy("") }
  }
  async function follow(id: string) {
    const [owner, term] = id.split("/")
    setError("")
    try {
      await studioApi("news/model-updates", "POST", { kind: "model", owner, term })
      setFollowed(old => [...old, id])
    } catch (e) { setError(e instanceof Error ? e.message : "Could not follow model") }
  }
  async function queue(id: string) {
    setError("")
    try {
      await studioApi("news/experiments", "POST", { name: id, url: "https://huggingface.co/" + id })
      setQueued(old => [...old, id])
    } catch (e) { setError(e instanceof Error ? e.message : "Could not queue model") }
  }
  function toggle(model: Model) {
    if (selected.some(m => m.id === model.id)) setSelected(selected.filter(m => m.id !== model.id))
    else if (selected.length < 3) setSelected([...selected, model])
  }
  const comparison = selected
  function details(m: Model) {
    const d = m.metadata
    return <div className="space-y-1 text-sm">
      <p>Task · {d.task || "Unknown"}</p><p>License · {d.license || "Unknown"}</p>
      <p>Access · {d.gated ? "Gated" : m.fetched ? "Public metadata" : "See model card"}</p>
      <p>Parameters · {d.parameters ? Intl.NumberFormat().format(d.parameters) : "Unknown"}</p>
      <p>Formats · {Object.entries(d.formats || {}).map(([f, v]) => f + (v.complete ? " " + bytes(v.bytes) : "")).join(", ") || "Unknown"}</p>
      <p>Languages · {Array.isArray(d.languages) ? d.languages.join(", ") || "Unknown" : d.languages || "Unknown"}</p>
    </div>
  }
  return <div className="space-y-4">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><Cpu className="size-5" /> Model Explorer</h2>
      <p className="text-sm text-muted-foreground">Compare discovered model cards and refresh their public metadata on demand.</p></div>
    <div className="flex flex-wrap gap-2"><Input className="flex-1" placeholder="Search discovered models…" value={query} onChange={e => setQuery(e.target.value)} />
      <Input className="flex-1" placeholder="organization/model" value={manual} onChange={e => setManual(e.target.value.trim())} />
      <Button variant="outline" disabled={!manual || !!busy} onClick={() => void refresh(manual)}>Add model</Button></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {comparison.length > 0 && <div className="rounded-xl border bg-card p-4"><h3 className="mb-3 font-semibold">Comparison</h3>
      <div className="grid gap-3 md:grid-cols-3">{comparison.map(m => <div key={m.id} className="space-y-2 rounded-lg border p-3"><strong>{m.id}</strong>{details(m)}
        <Button size="sm" variant="ghost" onClick={() => toggle(m)}>Remove</Button></div>)}</div></div>}
    {!models.length && <p className="text-sm text-muted-foreground">No models found. Sync Hugging Face feeds or add a model ID.</p>}
    <div className="grid gap-3 xl:grid-cols-2">{models.map(m => <div key={m.id} className="space-y-3 rounded-xl border bg-card p-4">
      <a href={"https://huggingface.co/" + m.id} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-semibold hover:underline">{m.id}<ExternalLink className="size-3" /></a>
      {m.fetched ? details(m) : <p className="text-sm text-muted-foreground">{m.summary}</p>}
      <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={!!busy} onClick={() => void refresh(m.id)}><RefreshCw className="size-3" /> Refresh metadata</Button>
        <Button size="sm" variant={selected.some(x => x.id === m.id) ? "secondary" : "ghost"} disabled={selected.length >= 3 && !selected.some(x => x.id === m.id)} onClick={() => toggle(m)}>{selected.some(x => x.id === m.id) ? "Selected" : "Compare"}</Button>
        <Button size="sm" variant="outline" disabled={queued.includes(m.id)} onClick={() => void queue(m.id)}><FlaskConical className="size-3" />{queued.includes(m.id) ? "Queued" : "Queue experiment"}</Button>
        <Button size="sm" variant="outline" disabled={followed.includes(m.id)} onClick={() => void follow(m.id)}><BellPlus className="size-3" />{followed.includes(m.id) ? "Following" : "Follow updates"}</Button>
        <ResearchCollectionPicker kind="model" reference={m.id} /></div>
    </div>)}</div>
    <p className="text-xs text-muted-foreground">Format sizes sum repository files of that format, including possible alternative quantizations. They are not RAM or VRAM measurements. Unknown fields require checking the model card.</p>
  </div>
}
