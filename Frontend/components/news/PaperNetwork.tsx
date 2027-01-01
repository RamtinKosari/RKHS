"use client"

import { useEffect, useState } from "react"
import { ExternalLink, Network, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { studioApi } from "@/lib/studio-api"
import type { ArticlePage } from "@/lib/news"

type Node = { id: string; title: string; url: string; date: string; citations: number }
type Graph = { center: string; nodes: Node[]; edges: string[][]; references: string[]; citing: string[] }
export default function PaperNetwork({ initial }: { initial: string | null }) {
  const [papers, setPapers] = useState<{ id: string; title: string }[]>([])
  const [paper, setPaper] = useState(initial || "")
  const [graph, setGraph] = useState<Graph | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    studioApi<ArticlePage>("news/articles?category=paper", "GET", undefined, controller.signal)
      .then(r => setPapers(r.items.map(a => ({ id: a.id, title: a.title }))))
      .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [])
  async function load(data: { article_id?: string; work_id?: string; force?: boolean }) {
    setBusy(true); setError("")
    try { const r = await studioApi<{ graph: Graph }>("news/network", "POST", data); setGraph(r.graph) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load network") }
    finally { setBusy(false) }
  }
  useEffect(() => {
    if (!initial) return
    const timer = window.setTimeout(() => { void load({ article_id: initial }) }, 0)
    return () => window.clearTimeout(timer)
  }, [initial])
  const nodes = graph ? new Map(graph.nodes.map(n => [n.id, n])) : new Map<string, Node>()
  const left = graph?.references.filter(id => id !== graph.center) || []
  const right = graph?.citing.filter(id => id !== graph.center) || []
  const positions = new Map<string, { x: number; y: number }>()
  if (graph) {
    positions.set(graph.center, { x: 50, y: 50 })
    left.forEach((id, i) => positions.set(id, { x: 16, y: 12 + i * 76 / Math.max(1, left.length - 1) }))
    right.forEach((id, i) => positions.set(id, { x: 84, y: 12 + i * 76 / Math.max(1, right.length - 1) }))
  }
  return <div className="space-y-4">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><Network className="size-5" /> Paper Network</h2>
      <p className="text-sm text-muted-foreground">Explore references and citing papers. Select a node to explore its neighborhood.</p></div>
    <div className="flex flex-wrap gap-2">
      <Select value={paper} onValueChange={setPaper}><SelectTrigger className="min-w-48 max-w-full"><SelectValue placeholder="Choose a recent paper" /></SelectTrigger>
        <SelectContent>{initial && !papers.some(p => p.id === initial) && <SelectItem value={initial}>Selected paper</SelectItem>}
          {papers.map(p => <SelectItem key={p.id} value={p.id}>{p.title}</SelectItem>)}</SelectContent></Select>
      <Button disabled={!paper || busy} onClick={() => void load({ article_id: paper })}>Explore</Button>
      {graph && <Button variant="outline" disabled={busy} onClick={() => void load({ work_id: graph.center, force: true })}><RefreshCw className="size-4" /> Refresh</Button>}
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {busy && <p className="text-sm text-muted-foreground">Loading citation neighborhood…</p>}
    {graph && <div className="overflow-x-auto rounded-xl border bg-card">
      <div className="relative h-[620px] min-w-[700px]">
        <div className="absolute left-[5%] top-2 text-xs text-muted-foreground">References</div>
        <div className="absolute right-[5%] top-2 text-xs text-muted-foreground">Citing papers</div>
        <svg className="absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
          {graph.edges.map(([a, b], i) => { const p = positions.get(a), q = positions.get(b); return p && q ?
            <line key={i} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="currentColor" strokeOpacity=".25" strokeWidth="1" vectorEffect="non-scaling-stroke" /> : null })}
        </svg>
        {[...positions].map(([id, p]) => { const n = nodes.get(id); return n && <button key={id} title={n.title}
          disabled={busy || id === graph.center} onClick={() => void load({ work_id: id })}
          className={"absolute w-[27%] -translate-x-1/2 -translate-y-1/2 rounded-lg border p-2 text-left text-xs shadow-sm " + (id === graph.center ? "border-primary bg-secondary font-semibold" : "bg-background hover:bg-muted")}
          style={{ left: p.x + "%", top: p.y + "%" }}><span className="line-clamp-2">{n.title}</span></button> })}
      </div>
    </div>}
    {graph && <a className="inline-flex items-center gap-1 text-sm hover:underline" href={"https://openalex.org/" + graph.center} target="_blank" rel="noopener noreferrer">Open center paper in OpenAlex <ExternalLink className="size-3" /></a>}
    <p className="text-xs text-muted-foreground">Each view includes up to eight references and eight recent citing papers. Lines connect citing works to their references. Coverage depends on OpenAlex.</p>
  </div>
}
