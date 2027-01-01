"use client"

import { useEffect, useState } from "react"
import { ExternalLink, Network, RefreshCw, Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { studioApi } from "@/lib/studio-api"
import type { ArticlePage } from "@/lib/news"

type Node = { id: string; title: string; url: string; paper_url?: string; pdf_url?: string; doi: string; date: string; citations: number }
type Graph = { center: string; nodes: Node[]; edges: string[][]; references: string[]; citing: string[] }
type Paper = { id: string; title: string }

export default function PaperNetwork({ initial }: { initial: string | null }) {
  const [papers, setPapers] = useState<Paper[]>([])
  const [query, setQuery] = useState("")
  const [paper, setPaper] = useState(initial || "")
  const [graph, setGraph] = useState<Graph | null>(null)
  const [selected, setSelected] = useState("")
  const [busy, setBusy] = useState(false)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setSearching(true)
      const params = new URLSearchParams({ category: "paper" })
      if (query.trim()) params.set("q", query.trim())
      studioApi<ArticlePage>("news/articles?" + params, "GET", undefined, controller.signal)
        .then(r => setPapers(r.items.map(a => ({ id: a.id, title: a.title }))))
        .catch(e => { if (!controller.signal.aborted) setError(e.message) })
        .finally(() => { if (!controller.signal.aborted) setSearching(false) })
    }, query ? 180 : 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [query])
  async function load(data: { article_id?: string; work_id?: string; force?: boolean }) {
    setBusy(true); setError("")
    try {
      const r = await studioApi<{ graph: Graph }>("news/network", "POST", data)
      setGraph(r.graph); setSelected(r.graph.center)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load network") }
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
  const active = nodes.get(selected)
  return <div className="space-y-4">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><Network className="size-5" /> Paper Network</h2>
      <p className="text-sm text-muted-foreground">Search indexed papers, then explore references and citing papers. Select a node to open it or explore its connections.</p></div>
    <div className="space-y-2 rounded-xl border bg-card p-3">
      <label className="relative block"><Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
        <Input aria-label="Search indexed papers" placeholder="Search papers by title or source…" className="pl-9" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <div className="max-h-44 space-y-1 overflow-y-auto" aria-label="Matching papers">
        {searching ? <p className="text-xs text-muted-foreground">Searching…</p> : papers.length ? papers.map(p =>
          <button key={p.id} type="button" className={"block w-full rounded-md px-2 py-1.5 text-left text-sm " + (paper === p.id ? "bg-secondary" : "hover:bg-muted")}
            onClick={() => setPaper(p.id)}>{p.title}</button>) :
          <p className="text-xs text-muted-foreground">No matching indexed papers.</p>}
      </div>
      <Button disabled={!paper || busy} onClick={() => void load({ article_id: paper })}>Explore selected paper</Button>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {busy && <p className="text-sm text-muted-foreground">Loading citation neighborhood…</p>}
    {graph && <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border bg-card">
        <div className="relative h-[620px] min-w-[700px]">
          <div className="absolute left-[5%] top-2 text-xs text-muted-foreground">References</div>
          <div className="absolute right-[5%] top-2 text-xs text-muted-foreground">Citing papers</div>
          <svg className="absolute inset-0 size-full" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden>
            {graph.edges.map(([a, b], i) => { const p = positions.get(a), q = positions.get(b); return p && q ?
              <line key={i} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="currentColor" strokeOpacity=".25" strokeWidth="1" vectorEffect="non-scaling-stroke" /> : null })}
          </svg>
          {[...positions].map(([id, p]) => { const n = nodes.get(id); return n && <button key={id} title={n.title}
            aria-pressed={selected === id} disabled={busy} onClick={() => setSelected(id)}
            className={"absolute w-[27%] -translate-x-1/2 -translate-y-1/2 rounded-lg border p-2 text-left text-xs shadow-sm " + (selected === id ? "border-primary bg-secondary font-semibold" : "bg-background hover:bg-muted")}
            style={{ left: p.x + "%", top: p.y + "%" }}><span className="line-clamp-2">{n.title}</span></button> })}
        </div>
      </div>
      {active && <div className="space-y-2 rounded-xl border bg-card p-4">
        <h3 className="font-semibold">{active.title}</h3>
        <p className="text-xs text-muted-foreground">{active.date || "Date unknown"} · {active.citations} citations {active.id === graph.center && "· Center paper"}</p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" asChild><a href={active.paper_url || active.doi || active.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" /> Open paper</a></Button>
          {active.pdf_url && <Button size="sm" variant="outline" asChild><a href={active.pdf_url} target="_blank" rel="noopener noreferrer">Open PDF</a></Button>}
          {active.id !== graph.center && <Button size="sm" variant="outline" disabled={busy} onClick={() => void load({ work_id: active.id })}><Network className="size-4" /> Explore connections</Button>}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void load({ work_id: graph.center, force: true })}><RefreshCw className="size-4" /> Refresh graph</Button>
        </div>
      </div>}
    </div>}
    <p className="text-xs text-muted-foreground">Each view includes up to eight references and eight recent citing papers from OpenAlex. Open paper uses the publisher landing page or DOI when available, with OpenAlex as a fallback. Access depends on the publisher.</p>
  </div>
}
