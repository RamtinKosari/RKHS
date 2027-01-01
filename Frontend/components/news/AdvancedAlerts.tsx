"use client"

import { useCallback, useEffect, useState } from "react"
import { BellRing, Eye, Pencil, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { studioApi } from "@/lib/studio-api"
import { newsDate } from "@/lib/news"
import { notificationSounds, soundLabels, type NotificationSound } from "@/lib/notification-sound"

type Category = "all" | "technology" | "paper" | "model"
type Rule = { id?: number; name: string; category: Category; keywords: string[]; required: string[]; exclude: string[]; sources: string[]; languages: string[]; licenses: string[]; max_billions: number | null; ungated: boolean; enabled: boolean; sound: NotificationSound }
type Hit = { rule_id: number; created: number; id: string; title: string; url: string; source: string }
type Item = Pick<Hit, "id" | "title" | "url" | "source">
type Draft = Omit<Rule, "keywords" | "required" | "exclude" | "sources" | "languages" | "licenses" | "max_billions"> & {
  keywords: string; required: string; exclude: string; sources: string; languages: string; licenses: string; max_billions: string
}
const blank = (): Draft => ({ name: "", category: "all", keywords: "", required: "", exclude: "", sources: "", languages: "", licenses: "", max_billions: "", ungated: false, enabled: true, sound: "chime" })
function draftOf(r: Rule): Draft {
  return { ...r, keywords: r.keywords.join(", "), required: r.required.join(", "), exclude: r.exclude.join(", "), sources: r.sources.join(", "),
    languages: r.languages.join(", "), licenses: r.licenses.join(", "), max_billions: r.max_billions?.toString() ?? "" }
}
function ruleOf(d: Draft): Rule {
  const split = (s: string) => s.split(",").map(x => x.trim()).filter(Boolean)
  const model = d.category === "model"
  return { ...d, keywords: split(d.keywords), required: split(d.required), exclude: split(d.exclude), sources: split(d.sources),
    languages: model ? split(d.languages) : [], licenses: model ? split(d.licenses) : [],
    max_billions: model && d.max_billions ? Number(d.max_billions) : null, ungated: model && d.ungated }
}

export default function AdvancedAlerts({ sources = [] }: { sources?: string[] }) {
  const [rules, setRules] = useState<Rule[]>([])
  const [hits, setHits] = useState<Hit[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)
  const [preview, setPreview] = useState<Item[] | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    try { const data = await studioApi<{ rules: Rule[]; hits: Hit[] }>("news/advanced-alerts"); setRules(data.rules); setHits(data.hits) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load alerts") }
  }, [])
  useEffect(() => { const t = window.setTimeout(() => void load(), 0); return () => window.clearTimeout(t) }, [load])
  async function run(action: () => Promise<void>) {
    setBusy(true); setError("")
    try { await action() } catch (e) { setError(e instanceof Error ? e.message : "Alert operation failed") }
    finally { setBusy(false) }
  }
  function edit(r?: Rule) { setDraft(r ? draftOf(r) : blank()); setPreview(null); setError("") }
  function change(patch: Partial<Draft>) { setDraft(d => d ? { ...d, ...patch } : d); setPreview(null) }
  function save() {
    if (!draft) return
    const rule = ruleOf(draft)
    void run(async () => { await studioApi("news/advanced-alerts" + (rule.id ? "/" + rule.id : ""), rule.id ? "PUT" : "POST", rule); setDraft(null); await load() })
  }
  function previewRule() {
    if (!draft) return
    void run(async () => { const result = await studioApi<{ items: Item[] }>("news/advanced-alerts/preview", "POST", ruleOf(draft)); setPreview(result.items) })
  }
  return <div className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="flex items-center gap-2 text-lg font-semibold"><BellRing className="size-5" /> Advanced Alerts</h2>
      <p className="text-sm text-muted-foreground">Match new articles against your own conditions and send them to the notification inbox.</p></div>
      <Button onClick={() => edit()}><Plus /> New alert</Button></div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {draft && <form className="space-y-3 rounded-xl border bg-card p-4" onSubmit={e => { e.preventDefault(); save() }}>
      <h3 className="font-semibold">{draft.id ? "Edit alert" : "New alert"}</h3>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="grid gap-1 text-sm">Name<Input required value={draft.name} onChange={e => change({ name: e.target.value })} /></label>
        <label className="grid gap-1 text-sm">Content type<Select value={draft.category} onValueChange={v => change({ category: v as Category })}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{(["all", "technology", "paper", "model"] as const).map(c => <SelectItem key={c} value={c}>{c === "all" ? "All content" : c}</SelectItem>)}</SelectContent></Select></label>
        {([["keywords", "Any of these keywords"], ["required", "Also require any of these"], ["exclude", "Exclude keywords"], ["sources", "Exact source names"]] as const).map(([field, label]) =>
          <label key={field} className="grid gap-1 text-sm">{label}<Input list={field === "sources" ? "alert-sources" : undefined} value={draft[field]} onChange={e => change({ [field]: e.target.value })} placeholder="Comma separated" /></label>)}
        <datalist id="alert-sources">{sources.map(s => <option key={s} value={s} />)}</datalist>
        {draft.category === "model" && <>
          <label className="grid gap-1 text-sm">Maximum parameters (billions)<Input type="number" min="0.001" max="10000" step="any" value={draft.max_billions} onChange={e => change({ max_billions: e.target.value })} placeholder="3" /></label>
          <label className="grid gap-1 text-sm">Any language codes<Input value={draft.languages} onChange={e => change({ languages: e.target.value })} placeholder="en, fa, de" /></label>
          <label className="grid gap-1 text-sm">Any licenses<Input value={draft.licenses} onChange={e => change({ licenses: e.target.value })} placeholder="mit, apache-2.0" /></label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.ungated} onChange={e => change({ ungated: e.target.checked })} /> Require ungated access</label>
        </>}
        <label className="grid gap-1 text-sm">Notification sound<Select value={draft.sound} onValueChange={v => change({ sound: v as NotificationSound })}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{notificationSounds.map(s => <SelectItem key={s} value={s}>{soundLabels[s]}</SelectItem>)}</SelectContent></Select></label>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.enabled} onChange={e => change({ enabled: e.target.checked })} /> Enabled</label>
      <p className="text-xs text-muted-foreground">Each filled condition must match. Keyword and source lists use any listed value. Model filters require available metadata.</p>
      <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy}>Save alert</Button>
        <Button type="button" variant="outline" disabled={busy} onClick={previewRule}><Eye /> Preview matches</Button>
        <Button type="button" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button></div>
      {preview && <div className="space-y-1 rounded-lg border p-3 text-sm"><strong>Preview · {preview.length} matches</strong>
        {!preview.length && <p className="text-muted-foreground">No matches in the latest 3,000 indexed articles.</p>}
        {preview.map(i => <a key={i.id} className="block hover:underline" href={i.url} target="_blank" rel="noopener noreferrer">{i.title} · {i.source}</a>)}</div>}
    </form>}
    <div className="grid gap-2">{rules.map(r => <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-3">
      <div className="min-w-0"><strong>{r.name}</strong><p className="truncate text-xs text-muted-foreground">{r.category} · {[...r.keywords, ...r.required].join(", ") || "Model metadata filters"} · {soundLabels[r.sound]}</p></div>
      <div className="flex items-center gap-2"><label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={r.enabled} disabled={busy} onChange={e => void run(async () => {
        await studioApi("news/advanced-alerts/" + r.id, "PUT", { ...r, enabled: e.target.checked }); await load()
      })} /> On</label>
      <Button size="icon-sm" variant="outline" aria-label={"Edit " + r.name} onClick={() => edit(r)}><Pencil /></Button>
      <Button size="icon-sm" variant="ghost" aria-label={"Delete " + r.name} disabled={busy} onClick={() => {
        if (window.confirm("Delete this alert and its match history?")) void run(async () => { await studioApi("news/advanced-alerts/" + r.id, "DELETE"); if (draft?.id === r.id) setDraft(null); await load() })
      }}><Trash2 /></Button></div>
    </div>)}</div>
    <h3 className="font-semibold">Recent matches</h3>
    {!hits.length && <p className="text-sm text-muted-foreground">New matches appear here after feeds refresh.</p>}
    {hits.map(h => <div key={h.rule_id + h.id} className="rounded-lg border p-3 text-sm"><a className="font-medium hover:underline" href={h.url} target="_blank" rel="noopener noreferrer">{h.title}</a>
      <p className="text-xs text-muted-foreground">{rules.find(r => r.id === h.rule_id)?.name} · {h.source} · {newsDate(h.created)}</p></div>)}
    <p className="text-xs text-muted-foreground">Alerts run on newly indexed items after a feed’s first successful check. Existing topic notifications may also fire. Rules use local keyword matching without AI.</p>
  </div>
}
