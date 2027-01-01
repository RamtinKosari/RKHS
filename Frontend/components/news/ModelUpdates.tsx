"use client"

import { useCallback, useEffect, useState } from "react"
import { Bell, RefreshCw, Sparkles, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { studioApi } from "@/lib/studio-api"
import { newsDate } from "@/lib/news"
import { notificationSounds, soundLabels, type NotificationSound } from "@/lib/notification-sound"

type Watch = { id: number; kind: "model" | "family"; owner: string; term: string; enabled: number; alert: number; sound: NotificationSound; checked: number; error: string; initialized: number }
type Update = { id: string; watch_id: number; model_id: string; kind: string; changes: string[]; created: number; unread: number }
type Data = { watches: Watch[]; events: Update[] }

export default function ModelUpdates() {
  const [data, setData] = useState<Data>({ watches: [], events: [] })
  const [kind, setKind] = useState<"model" | "family">("model")
  const [owner, setOwner] = useState("")
  const [term, setTerm] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try { setData(await studioApi<Data>("news/model-updates")) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load model watches") }
  }, [])
  useEffect(() => {
    const timer = window.setTimeout(() => { void load() }, 0)
    const poll = window.setInterval(() => { void load() }, 30000)
    return () => { window.clearTimeout(timer); window.clearInterval(poll) }
  }, [load])
  async function action(path: string, method: string, body?: unknown) {
    setBusy(true); setError("")
    try { await studioApi("news/model-updates" + path, method, body); await load(); return true }
    catch (e) { setError(e instanceof Error ? e.message : "Model watch failed"); await load(); return false }
    finally { setBusy(false) }
  }
  async function add(e: React.FormEvent) {
    e.preventDefault()
    if (await action("", "POST", { kind, owner, term })) { setOwner(""); setTerm("") }
  }
  function settings(w: Watch, patch: Partial<Watch>) {
    const next = { ...w, ...patch }
    void action("/" + w.id, "PUT", { enabled: !!next.enabled, alert: !!next.alert, sound: next.sound })
  }
  return <div className="space-y-4">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><Sparkles className="size-5" /> Model Updates</h2>
      <p className="text-sm text-muted-foreground">Follow a repository for revisions or a publisher’s model family for new releases.</p></div>
    <form className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-4" onSubmit={e => void add(e)}>
      <label className="grid gap-1 text-xs">Watch type<Select value={kind} onValueChange={v => setKind(v as "model" | "family")}>
        <SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="model">Model repository</SelectItem><SelectItem value="family">Model family</SelectItem></SelectContent></Select></label>
      <label className="grid flex-1 gap-1 text-xs">Publisher<Input required placeholder="Qwen" value={owner} onChange={e => setOwner(e.target.value.trim())} /></label>
      <label className="grid flex-1 gap-1 text-xs">{kind === "model" ? "Repository name" : "Family search term"}<Input required placeholder={kind === "model" ? "Qwen3-4B" : "Qwen3"} value={term} onChange={e => setTerm(e.target.value.trim())} /></label>
      <Button disabled={busy || !owner || !term} type="submit">Follow</Button>
    </form>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <h3 className="font-semibold">Following</h3>
    {!data.watches.length && <p className="text-sm text-muted-foreground">Add a model or family to start monitoring.</p>}
    {data.watches.map(w => <div key={w.id} className="space-y-2 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2"><div><strong>{w.owner}/{w.term}</strong><p className="text-xs text-muted-foreground">{w.kind} · Checked {newsDate(w.checked)}</p></div>
        <div className="flex gap-1"><Button size="icon-sm" variant="outline" aria-label="Refresh watch" disabled={busy} onClick={() => void action("/" + w.id + "/refresh", "POST")}><RefreshCw /></Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => settings(w, { enabled: w.enabled ? 0 : 1 })}>{w.enabled ? "Pause" : "Resume"}</Button>
          <Button size="icon-sm" variant="ghost" aria-label="Remove watch" disabled={busy} onClick={() => { if (window.confirm("Remove this watch and its history?")) void action("/" + w.id, "DELETE") }}><Trash2 /></Button></div></div>
      {w.error && <p className="text-sm text-destructive">{w.error}</p>}
      <div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={!!w.alert} disabled={busy} onChange={() => settings(w, { alert: w.alert ? 0 : 1 })} /><Bell className="size-4" /> Notify</label>
        <Select value={w.sound} onValueChange={v => settings(w, { sound: v as NotificationSound })}><SelectTrigger aria-label="Notification sound"><SelectValue /></SelectTrigger>
          <SelectContent>{notificationSounds.map(s => <SelectItem key={s} value={s}>{soundLabels[s]}</SelectItem>)}</SelectContent></Select></div>
    </div>)}
    <div className="flex items-center justify-between"><h3 className="font-semibold">Change history</h3>
      <Button size="sm" variant="outline" disabled={busy || !data.events.some(e => e.unread)} onClick={() => void action("/read", "POST")}>Mark all read</Button></div>
    {!data.events.length && <p className="text-sm text-muted-foreground">No changes recorded yet. The first successful check establishes a baseline.</p>}
    {data.events.map(e => <div key={e.id} className="rounded-lg border bg-card p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2"><a className="font-medium hover:underline" href={"https://huggingface.co/" + e.model_id} target="_blank" rel="noopener noreferrer">{e.model_id}</a>
        {!!e.unread && <span className="rounded-full bg-sky-500/15 px-2 text-xs text-sky-500">New</span>}</div>
      <p className="text-xs text-muted-foreground">{e.kind} · {newsDate(e.created)} {e.changes.length > 0 && "· " + e.changes.join(", ")}</p>
    </div>)}
    <p className="text-xs text-muted-foreground">Active watches check daily. Family searches examine the 30 newest matching public cards. Revision changes can include documentation or files. RKHS does not download weights.</p>
  </div>
}
