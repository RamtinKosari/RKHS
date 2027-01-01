"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Download, FilePlus2, Image, Layers, Network, Palette, PanelsTopLeft, Pencil, Save, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { studioApi } from "@/lib/studio-api"
import { useUnsavedWork } from "@/lib/unsaved-work"
import type { CreativeDocument, CreativeKind, Shape } from "@/lib/creative"
import CreativeCanvas from "./creative/CreativeCanvas"
import DrawioEditor from "./creative/DrawioEditor"

const kinds = [
  { id: "drawing", label: "Drawing", icon: Pencil }, { id: "diagram", label: "draw.io diagram", icon: Network },
  { id: "moodboard", label: "Moodboard", icon: Image }, { id: "storyboard", label: "Storyboard", icon: PanelsTopLeft },
] as const
const blank = (title: string, kind: CreativeKind): CreativeDocument => ({ id: "", title, kind, content: { xml: "", shapes: [] } })

export default function CreativeContent() {
  const [docs, setDocs] = useState<CreativeDocument[]>([])
  const [current, setCurrent] = useState<CreativeDocument | null>(null)
  const [dirty, setDirty] = useState(false)
  const [drawio, setDrawio] = useState("")
  const [useDrawio, setUseDrawio] = useState(false)
  const [editorVersion, setEditorVersion] = useState(0)
  const [newOpen, setNewOpen] = useState(false)
  const [title, setTitle] = useState("")
  const [kind, setKind] = useState<CreativeKind>("drawing")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const importRef = useRef<HTMLInputElement>(null)
  const openRef = useRef<HTMLInputElement>(null)
  const [serverOpen, setServerOpen] = useState(false)
  const [serverPath, setServerPath] = useState("")
  const load = useCallback(async () => {
    try {
      const [d, c] = await Promise.all([studioApi<{ documents: CreativeDocument[] }>("creative/documents"), studioApi<{ drawio_url: string }>("creative/config")])
      setDocs(d.documents); setDrawio(c.drawio_url)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load Creative Studio") }
  }, [])
  useEffect(() => {
    let alive = true
    Promise.all([studioApi<{ documents: CreativeDocument[] }>("creative/documents"), studioApi<{ drawio_url: string }>("creative/config")])
      .then(([d, c]) => { if (alive) { setDocs(d.documents); setDrawio(c.drawio_url) } })
      .catch(e => { if (alive) setError(e instanceof Error ? e.message : "Could not load Creative Studio") })
    return () => { alive = false }
  }, [])
  useUnsavedWork(dirty)
  function mayLeave() { return !dirty || window.confirm("Discard unsaved changes?") }
  function select(doc: CreativeDocument) {
    if (!mayLeave()) return
    setCurrent(doc); setDirty(!doc.id); setUseDrawio(doc.kind === "diagram" && !!drawio); setError("")
    setEditorVersion(n => n + 1)
  }
  function update(patch: Partial<CreativeDocument>) {
    setCurrent(d => d ? { ...d, ...patch } : d); setDirty(true)
  }
  const updateXml = useCallback((xml: string) => {
    setCurrent(d => d && d.content.xml !== xml ? { ...d, content: { ...d.content, xml } } : d)
    setDirty(true)
  }, [])
  async function save(xml?: string) {
    if (!current) return
    setBusy(true); setError("")
    try {
      const documentToSave = xml === undefined ? current : { ...current, content: { ...current.content, xml } }
      const { document } = await studioApi<{ document: CreativeDocument }>(`creative/documents${current.id ? "/" + current.id : ""}`, current.id ? "PUT" : "POST", documentToSave)
      setCurrent(document); setDirty(false); await load()
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save") }
    finally { setBusy(false) }
  }
  async function remove() {
    if (!current || !window.confirm("Delete this creative document?")) return
    try {
      if (current.id) await studioApi(`creative/documents/${current.id}`, "DELETE")
      setCurrent(null); setDirty(false); await load()
    } catch (e) { setError(e instanceof Error ? e.message : "Could not delete") }
  }
  async function upload(file: File) {
    const form = new FormData(); form.append("file", file)
    const response = await fetch("/api/creative/assets", { method: "POST", body: form })
    const body = await response.json()
    if (!response.ok) throw new Error(body.error || "Upload failed")
    return body.id as string
  }
  async function importDiagram(file?: File) {
    if (!file || !current) return
    try {
      if (file.size > 5000000) throw new Error("Diagram is too large")
      const xml = await file.text()
      if (!xml.includes("<mxfile") && !xml.includes("<mxGraphModel")) throw new Error("Choose a draw.io XML file")
      update({ content: { ...current.content, xml } })
      setUseDrawio(!!drawio); setEditorVersion(n => n + 1)
    } catch (e) { setError(e instanceof Error ? e.message : "Import failed") }
    finally { if (importRef.current) importRef.current.value = "" }
  }
  function openXml(xml: string, title: string) {
    if (!xml.includes("<mxfile") && !xml.includes("<mxGraphModel")) throw new Error("Choose a draw.io diagram")
    select({ ...blank(title.slice(0, 200) || "Imported diagram", "diagram"), content: { xml, shapes: [] } })
  }
  async function openLocal(file?: File) {
    if (!file) return
    try {
      if (file.size > 5000000) throw new Error("Diagram is too large")
      openXml(await file.text(), file.name.replace(/\.(drawio|xml)$/i, ""))
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open diagram") }
    finally { if (openRef.current) openRef.current.value = "" }
  }
  async function openServer() {
    try {
      const file = await studioApi<{ xml: string; title: string }>(`creative/diagram-file?path=${encodeURIComponent(serverPath.trim())}`)
      openXml(file.xml, file.title); setServerOpen(false); setServerPath("")
    } catch (e) { setError(e instanceof Error ? e.message : "Could not open diagram") }
  }
  function download() {
    if (!current) return
    const xml = current.kind === "diagram" && current.content.xml
    const blob = new Blob([xml || JSON.stringify(current, null, 2)], { type: xml ? "application/xml" : "application/json" })
    const url = URL.createObjectURL(blob), a = document.createElement("a")
    a.href = url; a.download = current.title.replace(/[^a-zA-Z0-9_-]+/g, "-") + (xml ? ".drawio" : ".json"); a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <section className="mx-auto max-w-[1600px] space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="flex items-center gap-2 text-2xl font-semibold"><Palette className="size-6" /> Creative Studio</h2>
      <p className="text-sm text-muted-foreground">Draw, organize visual references and edit diagrams locally.</p></div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => openRef.current?.click()}><Upload /> Open diagram</Button>
        <Button variant="outline" onClick={() => setServerOpen(true)}>Open from Storage</Button>
        <Button onClick={() => { setTitle(""); setKind("drawing"); setNewOpen(true) }}><FilePlus2 /> New document</Button>
        <input ref={openRef} hidden type="file" accept=".drawio,.xml" onChange={e => void openLocal(e.target.files?.[0])} />
      </div></div>
    {error && <p role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
    <div className="grid gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="space-y-2 rounded-xl border bg-card p-3"><h3 className="flex items-center gap-2 px-2 py-1 font-semibold"><Layers className="size-4" /> Documents</h3>
        {!docs.length && <p className="px-2 text-sm text-muted-foreground">No saved documents yet.</p>}
        {docs.map(d => { const Icon = kinds.find(k => k.id === d.kind)?.icon ?? Pencil; return <button key={d.id} onClick={() => select(d)}
          className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted", current?.id === d.id && "bg-muted")}>
          <Icon className="size-4 shrink-0" /><span className="truncate">{d.title}</span></button> })}
      </aside>
      <div className="min-w-0 space-y-3">
        {!current ? <div className="flex min-h-72 flex-col items-center justify-center gap-3 rounded-xl border border-dashed text-muted-foreground">
          <Palette className="size-9" /><p>Open a document or create one to begin.</p></div> : <>
          <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
            <Input className="min-w-36 flex-1" aria-label="Document title" value={current.title} maxLength={200} onChange={e => update({ title: e.target.value })} />
            <span className="text-xs text-muted-foreground">{dirty ? "Unsaved" : "Saved"}</span>
            <Button disabled={busy || !dirty || !current.title.trim()} onClick={() => void save()}><Save /> Save</Button>
            <Button variant="outline" aria-label="Export document" onClick={download}><Download /></Button>
            <Button variant="ghost" aria-label="Delete document" onClick={() => void remove()}><Trash2 /></Button>
          </div>
          {current.kind === "diagram" && <div className="flex flex-wrap items-center gap-2">
            {drawio && <><Button size="sm" variant={useDrawio ? "secondary" : "outline"} onClick={() => setUseDrawio(true)}>draw.io</Button>
              <Button size="sm" variant={!useDrawio ? "secondary" : "outline"} onClick={() => setUseDrawio(false)}>Local canvas</Button></>}
            <Button size="sm" variant="outline" onClick={() => importRef.current?.click()}><Upload /> Import .drawio</Button>
            <input ref={importRef} hidden type="file" accept=".drawio,.xml" onChange={e => void importDiagram(e.target.files?.[0])} />
            {!drawio && <p className="text-xs text-muted-foreground">Set RKHS_DRAWIO_URL on the backend to enable your self-hosted editor.</p>}
          </div>}
          {current.kind === "diagram" && useDrawio && drawio
            ? <DrawioEditor key={editorVersion} url={drawio} xml={current.content.xml} onChange={updateXml} canSave={!busy && !!current.title.trim()}
                saveStatus={busy ? "Saving…" : dirty ? "Unsaved" : "Saved"} saveError={error}
                onSave={xml => { if (!busy && current.title.trim()) { updateXml(xml); void save(xml) } }} />
            : <CreativeCanvas key={`${current.id || "new"}:${editorVersion}`} kind={current.kind} shapes={current.content.shapes}
              onChange={(shapes: Shape[]) => update({ content: { ...current.content, shapes } })} onUpload={upload} />}
        </>}
      </div>
    </div>
    <Dialog open={serverOpen} onOpenChange={setServerOpen}><DialogContent>
      <DialogHeader><DialogTitle>Open a Storage diagram</DialogTitle><DialogDescription>Enter the relative path of a .drawio or .xml file. Saving creates a Creative document.</DialogDescription></DialogHeader>
      <Input value={serverPath} onChange={e => setServerPath(e.target.value)} placeholder="Documents/Diagrams/project.drawio" />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button disabled={!serverPath.trim()} onClick={() => void openServer()}>Open</Button></DialogFooter>
    </DialogContent></Dialog>
    <Dialog open={newOpen} onOpenChange={setNewOpen}><DialogContent><DialogHeader><DialogTitle>New creative document</DialogTitle><DialogDescription>Choose a workspace for your project.</DialogDescription></DialogHeader>
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); if (!title.trim()) return; select(blank(title.trim(), kind)); setNewOpen(false) }}>
        <label className="grid gap-1 text-sm">Title<Input required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label className="grid gap-1 text-sm">Type<Select value={kind} onValueChange={v => setKind(v as CreativeKind)}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
          <SelectContent>{kinds.map(k => <SelectItem key={k.id} value={k.id}>{k.label}</SelectItem>)}</SelectContent></Select></label>
        <DialogFooter><Button type="submit">Create</Button></DialogFooter>
      </form></DialogContent></Dialog>
  </section>
}
