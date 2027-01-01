"use client"

import { useRef, useState } from "react"
import { Volume2, Download, FolderOpen, Pencil, Plus, RefreshCw, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { notificationSounds, soundLabels, playNotificationSound, type NotificationSound } from "@/lib/notification-sound"
import { studioApi } from "@/lib/studio-api"
import { type Feed, type NewsOverview, type Topic, newsDate } from "@/lib/news"

type Edit = { kind: "feed"; value: Feed } | { kind: "topic"; value: Topic } | { kind: "collection"; id?: number; name: string }
const blankFeed = (): Feed => ({ id: 0, name: "", url: "", kind: "rss", category: "technology", default_venue: "", enabled: true, interval: 60, last_fetch: null, last_success: null, error: null })
const blankTopic = (): Topic => ({ id: 0, name: "", color: "#6366f1", keywords: [], exclude: [], scope: "all", description: "", venues: [], match_mode: "any", enabled: true, alert: false, sound: "chime" })
export default function NewsManage({ section, data, onChange, onCollection, onError }: {
  section: "feeds" | "topics" | "collections" | "settings"; data: NewsOverview; onChange: () => void; onCollection: (id: number) => void; onError: (e: string) => void
}) {
  const [edit, setEdit] = useState<Edit | null>(null)
  const [keywords, setKeywords] = useState("")
  const [exclude, setExclude] = useState("")
  const [venues, setVenues] = useState("")
  const [retention, setRetention] = useState(String(data.retention_days))
  const [showImages, setShowImages] = useState(data.show_images)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const fileRef = useRef<HTMLInputElement>(null)
  function topicEdit(t: Topic) { setKeywords(t.keywords.join(", ")); setExclude(t.exclude.join(", ")); setVenues(t.venues.join(", ")); setError(""); setEdit({ kind: "topic", value: { ...t } }) }
  function feedEdit(f: Feed) { setError(""); setEdit({ kind: "feed", value: { ...f } }) }
  function collectionEdit(id?: number, name = "") { setError(""); setEdit({ kind: "collection", id, name }) }
  async function run(fn: () => Promise<unknown>, close = false) {
    setBusy(true); setError("")
    try { await fn(); if (close) setEdit(null); onChange() }
    catch (e) { const msg = e instanceof Error ? e.message : "Operation failed"; setError(msg); if (!close) onError(msg) }
    finally { setBusy(false) }
  }
  function save() {
    if (!edit) return
    if (edit.kind === "feed") {
      const f = edit.value
      void run(() => studioApi("news/feeds" + (f.id ? "/" + f.id : ""), f.id ? "PUT" : "POST", f), true)
    } else if (edit.kind === "topic") {
      const t = edit.value
      const split = (s: string) => s.split(",").map(x => x.trim()).filter(Boolean)
      void run(() => studioApi("news/topics" + (t.id ? "/" + t.id : ""), t.id ? "PUT" : "POST", { ...t, keywords: split(keywords), exclude: split(exclude), venues: split(venues) }), true)
    } else {
      void run(() => studioApi("news/collections" + (edit.id ? "/" + edit.id : ""), edit.id ? "PUT" : "POST", { name: edit.name }), true)
    }
  }
  function remove(kind: string, id: number, name: string) {
    if (window.confirm("Delete " + name + "? Existing articles will be kept.")) void run(() => studioApi("news/" + kind + "/" + id, "DELETE"))
  }
  async function importOpml(file?: File) {
    if (!file) return
    if (file.size > 1000000) { onError("OPML must be under 1 MB."); return }
    await run(async () => studioApi("news/subscriptions.opml", "POST", { opml: await file.text() }))
    if (fileRef.current) fileRef.current.value = ""
  }
  const actionButtons = (kind: string, id: number, name: string, onEdit: () => void) => <div className="flex shrink-0 gap-1">
    <Button size="icon-sm" variant="ghost" aria-label={"Edit " + name} onClick={onEdit}><Pencil /></Button>
    <Button size="icon-sm" variant="ghost" aria-label={"Delete " + name} disabled={busy} onClick={() => remove(kind, id, name)}><Trash2 /></Button>
  </div>
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">{{ feeds: "Feed subscriptions", topics: "Topic tracking", collections: "Collections", settings: "Offline settings" }[section]}</h2>
      {section !== "settings" && <Button onClick={() => section === "feeds" ? feedEdit(blankFeed()) : section === "topics" ? topicEdit(blankTopic()) : collectionEdit()}><Plus /> Add {section === "feeds" ? "feed" : section === "topics" ? "topic" : "collection"}</Button>}
    </div>
    {section === "feeds" && <>
      <p className="text-sm text-muted-foreground">RSS and Atom sources are fetched by the server. Counts show stored articles and those published in the last seven days. Publishers may return only a limited set of recent posts.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => fileRef.current?.click()}><Upload /> Import OPML</Button>
        <input ref={fileRef} type="file" accept=".opml,.xml,text/xml" hidden onChange={e => void importOpml(e.target.files?.[0])} />
        <Button variant="outline" asChild><a href="/api/news/subscriptions.opml"><Download /> Export OPML</a></Button>
      </div>
      {data.feeds.map(f => <div key={f.id} className="flex items-start gap-3 rounded-xl border bg-card p-4">
        <div className="min-w-0 flex-1"><div className="font-medium">{f.name} {!f.enabled && <span className="text-xs text-muted-foreground">· Paused</span>}</div>
          <p className="break-all text-xs text-muted-foreground">{f.url}</p>
          <p className="mt-1 text-xs text-muted-foreground">{f.category === "paper" ? "Papers" : "Technology"} · Last success {newsDate(f.last_success)} · Every {f.interval} min</p>
          <p className="mt-1 text-xs text-muted-foreground">{f.recent_count ?? 0} in the last 7 days · {f.total_count ?? 0} stored</p>
          {f.error && <p className="mt-1 text-xs text-destructive">{f.error}</p>}</div>
        <Button size="icon-sm" variant="outline" aria-label={"Refresh " + f.name} disabled={busy} onClick={() => void run(() => studioApi("news/feeds/" + f.id + "/refresh", "POST"))}><RefreshCw /></Button>
        {actionButtons("feeds", f.id, f.name, () => feedEdit(f))}
      </div>)}
    </>}
    {section === "topics" && <>
      <p className="text-sm text-muted-foreground">Track keywords or describe your interests. Matching uses local words in titles and summaries. Exclusions override matches. Alerts appear in the Automation inbox for new matches.</p>
      {data.topics.map(t => <div key={t.id} className="flex items-start gap-3 rounded-xl border bg-card p-4">
        <span className="mt-1 size-3 shrink-0 rounded-full" style={{ backgroundColor: t.color }} />
        <div className="min-w-0 flex-1"><div className="font-medium">{t.name} {!t.enabled && "· Paused"} {t.alert && "· Alerts on"}</div>
          <p className="mt-1 text-xs text-muted-foreground">{t.scope === "paper" ? "Papers" : t.scope === "technology" ? "Technology" : "All news"}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t.keywords.join(" · ")}</p>
          {t.description && <p className="mt-1 text-sm text-muted-foreground">{t.description}</p>}</div>
        {actionButtons("topics", t.id, t.name, () => topicEdit(t))}
      </div>)}
    </>}
    {section === "collections" && <>
      <p className="text-sm text-muted-foreground">Organize articles into collections from the reader’s Notes tab.</p>
      {!data.collections.length && <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">Create a collection to organize your reading.</p>}
      {data.collections.map(c => <div key={c.id} className="flex items-center gap-2 rounded-xl border bg-card p-4">
        <button className="flex flex-1 items-center gap-2 text-left font-medium hover:underline" onClick={() => onCollection(c.id)}><FolderOpen className="size-4" />{c.name} <span className="text-xs text-muted-foreground">({c.count})</span></button>
        {actionButtons("collections", c.id, c.name, () => collectionEdit(c.id, c.name))}
      </div>)}
    </>}
    {section === "settings" && <div className="space-y-3 rounded-xl border bg-card p-4">
      <p className="text-sm text-muted-foreground">Cached articles are stored on the RKHS server. Retention removes only old, unprotected feed entries. Saved articles, favorites, notes, highlights, collections, cached articles and reading history are retained.</p>
      <label className="grid max-w-xs gap-1 text-sm">Feed retention in days (0 keeps everything)<Input type="number" min={0} max={3650} value={retention} onChange={e => setRetention(e.target.value)} /></label>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={showImages} onChange={e => setShowImages(e.target.checked)} />
        Load publisher images <span className="text-xs text-muted-foreground">The server requests images and may visit article pages to find thumbnails.</span></label>
      <Button disabled={busy} onClick={() => void run(() => studioApi("news/settings", "PUT", { retention_days: Number(retention), show_images: showImages }))}>Save settings</Button>
    </div>}
    <Dialog open={!!edit} onOpenChange={open => { if (!open && !busy) setEdit(null) }}><DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
      <DialogHeader><DialogTitle>{edit?.kind === "feed" ? "Feed subscription" : edit?.kind === "topic" ? "Tracked topic" : "Collection"}</DialogTitle>
        <DialogDescription>Configure this item for your local news desk.</DialogDescription></DialogHeader>
      {edit?.kind === "feed" && <div className="space-y-3">
        <label className="grid gap-1 text-sm">Name<Input value={edit.value.name} onChange={e => setEdit({ ...edit, value: { ...edit.value, name: e.target.value } })} /></label>
        <label className="grid gap-1 text-sm">Feed URL<Input value={edit.value.url} onChange={e => setEdit({ ...edit, value: { ...edit.value, url: e.target.value } })} placeholder="https://example.org/feed" /></label>
        <label className="grid gap-1 text-sm">Type<Select value={edit.value.kind} onValueChange={v => {
          const oldKind = edit.value.kind
          const url = v === oldKind ? edit.value.url : v === "hf_papers" ? "https://huggingface.co/api/daily_papers"
            : v === "hf_models" ? "https://huggingface.co/api/models?author=Qwen&sort=createdAt&direction=-1&limit=30&full=true" : oldKind === "rss" ? edit.value.url : ""
          setEdit({ ...edit, value: { ...edit.value, kind: v as Feed["kind"], url,
            category: v === "hf_papers" ? "paper" : v === "hf_models" ? "technology" : edit.value.category } })
        }}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="rss">RSS / Atom</SelectItem><SelectItem value="hf_papers">Hugging Face Daily Papers</SelectItem><SelectItem value="hf_models">Hugging Face models</SelectItem></SelectContent></Select></label>
        {edit.value.kind === "hf_models" && <p className="text-xs text-muted-foreground">Use a Hugging Face models API URL with an author, search or pipeline_tag selector.</p>}
        <label className="grid gap-1 text-sm">Show in<Select value={edit.value.category} onValueChange={v => setEdit({ ...edit, value: { ...edit.value, category: v as Feed["category"] } })}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="technology">Technology</SelectItem><SelectItem value="paper">Papers</SelectItem></SelectContent></Select></label>
        <label className="grid gap-1 text-sm">Default journal or venue (optional)
          <Input value={edit.value.default_venue} placeholder="e.g. Nature Astronomy" onChange={e => setEdit({ ...edit, value: { ...edit.value, default_venue: e.target.value } })} /></label>
        <label className="grid gap-1 text-sm">Refresh interval (minutes)<Input type="number" min={15} max={10080} value={edit.value.interval} onChange={e => setEdit({ ...edit, value: { ...edit.value, interval: Number(e.target.value) } })} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.value.enabled} onChange={e => setEdit({ ...edit, value: { ...edit.value, enabled: e.target.checked } })} /> Enabled</label>
      </div>}
      {edit?.kind === "topic" && <div className="space-y-3">
        <label className="grid gap-1 text-sm">Name<Input value={edit.value.name} onChange={e => setEdit({ ...edit, value: { ...edit.value, name: e.target.value } })} /></label>
        <label className="flex items-center gap-2 text-sm">Color<input type="color" value={edit.value.color} onChange={e => setEdit({ ...edit, value: { ...edit.value, color: e.target.value } })} /></label>
        <label className="grid gap-1 text-sm">Track in<Select value={edit.value.scope} onValueChange={v => setEdit({ ...edit, value: { ...edit.value, scope: v as Topic["scope"] } })}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All news</SelectItem><SelectItem value="paper">Papers</SelectItem><SelectItem value="technology">Technology</SelectItem></SelectContent></Select></label>
        <label className="grid gap-1 text-sm">What are you looking for?
          <textarea className="min-h-20 rounded-lg border bg-background p-2" maxLength={2000} placeholder="Research on efficient speech recognition for low-power CPUs" value={edit.value.description}
            onChange={e => setEdit({ ...edit, value: { ...edit.value, description: e.target.value } })} />
          <span className="text-xs text-muted-foreground">Matches at least two meaningful words from your description. This runs locally.</span></label>
        <label className="grid gap-1 text-sm">Keywords, separated by commas<Input value={keywords} onChange={e => setKeywords(e.target.value)} /></label>
        <label className="grid gap-1 text-sm">Keyword matching<Select value={edit.value.match_mode} onValueChange={v => setEdit({ ...edit, value: { ...edit.value, match_mode: v as Topic["match_mode"] } })}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="any">Any keyword</SelectItem><SelectItem value="all">All keywords</SelectItem></SelectContent></Select></label>
        <label className="grid gap-1 text-sm">Journals or venues, separated by commas (optional)
          <Input value={venues} onChange={e => setVenues(e.target.value)} placeholder="Nature Astronomy, arXiv" /></label>
        <label className="grid gap-1 text-sm">Excluded terms<Input value={exclude} onChange={e => setExclude(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.value.enabled} onChange={e => setEdit({ ...edit, value: { ...edit.value, enabled: e.target.checked } })} /> Track topic</label>
        <div className="grid gap-1 text-sm">Notification sound
          <div className="flex gap-2">
            <Select value={edit.value.sound || "chime"} onValueChange={v => setEdit({ ...edit, value: { ...edit.value, sound: v as NotificationSound } })}>
              <SelectTrigger className="flex-1"><SelectValue /></SelectTrigger>
              <SelectContent>{notificationSounds.map(sound => <SelectItem key={sound} value={sound}>{soundLabels[sound]}</SelectItem>)}</SelectContent>
            </Select>
            <Button type="button" variant="outline" size="sm" disabled={edit.value.sound === "silent"} onClick={() => playNotificationSound(edit.value.sound || "chime", 0, true)}><Volume2 /> Preview</Button>
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.value.alert} onChange={e => setEdit({ ...edit, value: { ...edit.value, alert: e.target.checked } })} /> Notify in Automation inbox</label>
      </div>}
      {edit?.kind === "collection" && <label className="grid gap-1 text-sm">Name<Input value={edit.name} onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button disabled={busy} onClick={save}>Save</Button></DialogFooter>
    </DialogContent></Dialog>
  </div>
}
