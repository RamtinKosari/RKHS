"use client"

import { useCallback, useEffect, useState } from "react"
import { ExternalLink, Radar, RefreshCw, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { studioApi } from "@/lib/studio-api"
import { newsDate } from "@/lib/news"

type Citation = { id: string; title: string; url: string; date: string; citations: number; unread: boolean }
type Watch = { article_id: string; title: string; url: string; work_id: string; checked: number; citation_count: number | null; error: string; enabled: number; unread: number; citations: Citation[] }

export default function ResearchRadar({ onOpen }: { onOpen: (id: string) => void }) {
  const [items, setItems] = useState<Watch[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const load = useCallback(async () => {
    try { const r = await studioApi<{ items: Watch[] }>("news/radar"); setItems(r.items) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load radar") }
    finally { setLoading(false) }
  }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(timer)
  }, [load])
  async function action(id: string, method: string, suffix = "", data?: unknown) {
    setBusy(id); setError("")
    try { await studioApi("news/radar/" + id + suffix, method, data) }
    catch (e) { setError(e instanceof Error ? e.message : "Radar update failed") }
    finally { await load(); setBusy("") }
  }
  return <div className="space-y-4">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><Radar className="size-5" /> Research Radar</h2>
      <p className="text-sm text-muted-foreground">Track papers from the reader and discover newer papers that cite them through OpenAlex.</p></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {loading ? <p className="text-sm text-muted-foreground">Loading radar…</p> : !items.length &&
      <div className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Open a paper in News and choose Track in Radar to start.</div>}
    {items.map(w => <div key={w.article_id} className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><button className="text-left font-semibold hover:underline" onClick={() => onOpen(w.article_id)}>{w.title}</button>
          <p className="text-xs text-muted-foreground">{w.citation_count ?? "Unknown"} citations · Checked {newsDate(w.checked)} {w.unread > 0 && "· " + w.unread + " new"}</p></div>
        <div className="flex gap-1">
          <Button size="icon-sm" variant="outline" aria-label="Refresh citation watch" disabled={!!busy} onClick={() => void action(w.article_id, "POST", "/refresh")}><RefreshCw className="size-4" /></Button>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void action(w.article_id, "PUT", "", { enabled: !w.enabled })}>{w.enabled ? "Pause" : "Resume"}</Button>
          <Button size="icon-sm" variant="ghost" aria-label="Remove watch" disabled={!!busy} onClick={() => { if (window.confirm("Remove this research watch?")) void action(w.article_id, "DELETE") }}><Trash2 className="size-4" /></Button>
        </div>
      </div>
      {w.error && <p className="text-sm text-destructive">{w.error}</p>}
      {w.unread > 0 && <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void action(w.article_id, "POST", "/read")}>Mark updates read</Button>}
      {w.citations.map(c => <a key={c.id} href={c.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 rounded-lg border p-2 text-sm hover:bg-muted">
        <span className="flex-1">{c.title}<span className="block text-xs text-muted-foreground">{c.date} · {c.citations} citations</span></span>
        {c.unread && <span className="text-xs text-sky-500">New</span>}<ExternalLink className="size-3" /></a>)}
      {!w.citations.length && <p className="text-xs text-muted-foreground">No citing papers recorded yet. Refresh to check OpenAlex.</p>}
    </div>)}
    <p className="text-xs text-muted-foreground">Watches check daily while RKHS runs. The latest 50 citing papers are checked per watch. Initial results are marked read.</p>
  </div>
}
