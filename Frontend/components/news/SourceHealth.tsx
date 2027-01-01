"use client"

import { useEffect, useState } from "react"
import { Activity, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { studioApi } from "@/lib/studio-api"
import { newsDate } from "@/lib/news"

type Health = { id: number; name: string; url: string; status: string; enabled: number; interval: number;
  last_success: number | null; last_check: number | null; checks: number; failures: number; average_ms: number | null;
  recent_articles: number; error: string | null }
export default function SourceHealth() {
  const [items, setItems] = useState<Health[]>([])
  const [filter, setFilter] = useState("all")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function load() {
    try { const r = await studioApi<{ items: Health[] }>("news/health"); setItems(r.items) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load source health") }
  }
  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    const poll = window.setInterval(() => { void load() }, 15000)
    return () => { window.clearTimeout(timer); window.clearInterval(poll) }
  }, [])
  async function refresh(id: number) {
    setBusy(true); setError("")
    try {
      const result = await studioApi<{ queued: boolean; message?: string }>("news/feeds/" + id + "/refresh", "POST")
      if (!result.queued) setError(result.message || "A refresh is already running.")
      await load()
    }
    catch (e) { setError(e instanceof Error ? e.message : "Refresh failed") }
    finally { setBusy(false) }
  }
  const shown = items.filter(i => filter === "all" || i.status === filter)
  return <div className="space-y-4">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><Activity className="size-5" /> Source Health</h2>
      <p className="text-sm text-muted-foreground">Inspect feed reliability, response times and recent activity.</p></div>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-4">{["healthy", "failing", "stale", "unverified"].map(s =>
      <div key={s} className="rounded-lg border bg-card p-3"><p className="text-xs capitalize text-muted-foreground">{s}</p>
        <p className="text-xl font-semibold">{items.filter(i => i.status === s).length}</p></div>)}</div>
    <Select value={filter} onValueChange={setFilter}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>
      {["all", "healthy", "failing", "stale", "unverified", "paused"].map(s => <SelectItem key={s} value={s}>{s === "all" ? "All sources" : s}</SelectItem>)}</SelectContent></Select>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {shown.map(i => <div key={i.id} className="flex items-start gap-3 rounded-xl border bg-card p-4">
      <div className="min-w-0 flex-1 space-y-1"><div className="flex flex-wrap items-center gap-2"><strong>{i.name}</strong>
        <span className={"rounded-full px-2 py-0.5 text-xs " + (i.status === "failing" ? "bg-destructive/15 text-destructive" : "bg-secondary")}>{i.status}</span></div>
        <p className="break-all text-xs text-muted-foreground">{i.url}</p>
        <p className="text-xs text-muted-foreground">Last success · {newsDate(i.last_success)}</p>
        <p className="text-xs text-muted-foreground">7 days · {i.checks} checks · {i.failures} failures · {i.average_ms === null ? "No timing" : Math.round(i.average_ms) + " ms average"} · {i.recent_articles} articles</p>
        {i.error && <p className="text-sm text-destructive">{i.error}</p>}
      </div>
      <Button size="icon-sm" variant="outline" aria-label={"Refresh " + i.name} disabled={busy} onClick={() => void refresh(i.id)}><RefreshCw /></Button>
    </div>)}
    {!shown.length && <p className="text-sm text-muted-foreground">No sources in this view.</p>}
    <p className="text-xs text-muted-foreground">Timing includes the feed request. Check history starts after this update and is retained for 30 days.</p>
  </div>
}
