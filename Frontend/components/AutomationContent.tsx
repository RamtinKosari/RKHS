"use client"

import { useCallback, useEffect, useState } from "react"
import { ArrowDown, ArrowDownToLine, ArrowUp, Check, Clock, GitBranch, History, Play, Plus, RotateCcw, Settings2, Trash2, Workflow as WorkflowIcon, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { studioApi } from "@/lib/studio-api"
import NotificationSoundControl from "./NotificationSoundControl"
import { notificationSounds, soundLabels, playNotificationSound, type NotificationSound } from "@/lib/notification-sound"
import type { Topic } from "@/lib/news"
import { useUnsavedWork } from "@/lib/unsaved-work"
import { automationInboxEvent, actionLabels, triggerLabels, filters, type Action, type ActionType, type Notice, type Run, type Trigger, type Workflow } from "@/lib/automation"
import { cn } from "@/lib/utils"

const newsMessageTemplate = "[RKHS] (Checkout) : {title}\n{summary}\nTopic: {category}\nSource: {source}\n{url}"
function previewMessage(template: string, news: boolean, topic: string) {
  const values: Record<string, string> = {
    title: "New speech model released", category: topic || "Speech · STT & TTS", kind: topic || "Speech · STT & TTS",
    summary: "The model runs locally on a CPU. It supports live transcription.",
    source: "Example publisher", url: "https://example.org/article",
  }
  let message = template.replace(/\{(title|category|kind|summary|source|url)\}/g, (_, key: string) => values[key])
  if (news && !template.includes("{summary}")) message += "\n" + values.summary + "\nTopic: " + values.category + "\nSource: " + values.source
  if (!message.startsWith("[RKHS]")) message = "[RKHS] (Checkout) : " + message
  return message
}
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]
const defaultZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
function draft(): Workflow {
  return { id: "", name: "", trigger: "storage.file.uploaded", extension: ".pdf", weekday: 6, time: "09:00",
    timezone: defaultZone(), actions: [{ type: "bookshelf.import_pdf" }], enabled: false }
}
function allowed(trigger: Trigger): ActionType[] {
  const actions: ActionType[] = ["planner.create_task", "notification.inbox", "report.weekly", "activity.log"]
  if (trigger.startsWith("schedule.")) actions.unshift("news.digest")
  if (trigger === "storage.file.uploaded") actions.unshift("bookshelf.import_pdf", "storage.copy")
  if (trigger === "finance.transaction.created") actions.unshift("finance.budget_alert")
  if (trigger === "creative.document.saved") actions.unshift("creative.snapshot")
  return actions
}
const schedules = ["schedule.daily", "schedule.weekly", "schedule.monthly"]
const recipes: { name: string; trigger: Trigger; actions: Action[]; filter?: string; extension?: string }[] = [
  { name: "PDF to Bookshelf", trigger: "storage.file.uploaded", extension: ".pdf", actions: [{ type: "bookshelf.import_pdf" }] },
  { name: "Study follow-up", trigger: "planner.session.stopped", filter: "study", actions: [{ type: "planner.create_task", title: "Review study session", days: 1 }] },
  { name: "Budget check", trigger: "finance.transaction.created", filter: "expense", actions: [{ type: "finance.budget_alert" }] },
  { name: "Creative backup", trigger: "creative.document.saved", actions: [{ type: "creative.snapshot" }] },
  { name: "Weekly news digest", trigger: "schedule.weekly", actions: [{ type: "news.digest" }] },
  { name: "News topic notification", trigger: "news.article.matched", actions: [{ type: "notification.inbox", message: newsMessageTemplate, sound: "topic" }] },
  { name: "Weekly review", trigger: "schedule.weekly", actions: [{ type: "report.weekly" }, { type: "notification.inbox", message: "Weekly report is ready" }] },
  { name: "Daily planning", trigger: "schedule.daily", actions: [{ type: "planner.create_task", title: "Plan the day", days: 0 }] },
]

export default function AutomationContent() {
  const [workflows, setWorkflows] = useState<Workflow[]>([])
  const [runs, setRuns] = useState<Run[]>([])
  const [notices, setNotices] = useState<Notice[]>([])
  const [newsTopics, setNewsTopics] = useState<Topic[]>([])
  const [inboxTopic, setInboxTopic] = useState("")
  const [documents, setDocuments] = useState<{ id: string; title: string; kind: string }[]>([])
  const [current, setCurrent] = useState<Workflow | null>(null)
  const [dirty, setDirty] = useState(false)
  const [tab, setTab] = useState<"workflows" | "history" | "inbox">("workflows")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState<Workflow | null>(null)
  const [path, setPath] = useState("")
  const [sample, setSample] = useState(() => ({ title: "Example", kind: "", category: "Other", amount: "10.00", date: new Date().toISOString().slice(0, 10), id: "" }))
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(n => n + 1), [])
  useEffect(() => {
    let alive = true
    const fetchData = () => studioApi<{ workflows: Workflow[]; runs: Run[]; notifications: Notice[] }>("automation")
      .then(d => { if (alive) { setWorkflows(d.workflows); setRuns(d.runs); setNotices(d.notifications) } })
      .catch(e => { if (alive) setError(e.message) })
    void fetchData()
    const timer = window.setInterval(fetchData, 10000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [revision])
  useEffect(() => {
    let live = true
    studioApi<{ topics: Topic[] }>("news/topics").then(d => { if (live) setNewsTopics(d.topics) }).catch(() => {})
    return () => { live = false }
  }, [revision])
  useEffect(() => {
    const open = () => {
      try { window.sessionStorage.removeItem(automationInboxEvent) } catch { /* Storage may be disabled. */ }
      setTab("inbox")
    }
    try { if (window.sessionStorage.getItem(automationInboxEvent)) open() } catch { /* Storage may be disabled. */ }
    window.addEventListener(automationInboxEvent, open)
    return () => window.removeEventListener(automationInboxEvent, open)
  }, [])
  useUnsavedWork(dirty)
  function choose(w: Workflow) {
    if (dirty && !window.confirm("Discard unsaved workflow changes?")) return
    setCurrent(w); setDirty(!w.id); setError(""); setTab("workflows")
  }
  function patch(data: Partial<Workflow>) { setCurrent(w => w ? { ...w, ...data } : w); setDirty(true) }
  function actionPatch(index: number, data: Partial<Action>) {
    if (current) patch({ actions: current.actions.map((a, i) => i === index ? { ...a, ...data } : a) })
  }
  function reorder(index: number, direction: number) {
    if (!current) return
    const actions = [...current.actions], to = index + direction
    if (to < 0 || to >= actions.length) return
    ;[actions[index], actions[to]] = [actions[to], actions[index]]
    patch({ actions })
  }
  async function act(fn: () => Promise<void>) {
    setBusy(true); setError("")
    try { await fn(); refresh() } catch (e) { setError(e instanceof Error ? e.message : "Action failed") }
    finally { setBusy(false) }
  }
  function save() {
    if (!current) return
    void act(async () => {
      const { workflow } = await studioApi<{ workflow: Workflow }>(`automation/workflows${current.id ? "/" + current.id : ""}`, current.id ? "PUT" : "POST", current)
      setCurrent(workflow); setDirty(false)
    })
  }
  function remove() {
    if (!current || !window.confirm("Delete this workflow? Its existing run history remains.")) return
    void act(async () => {
      if (current.id) await studioApi(`automation/workflows/${current.id}`, "DELETE")
      setCurrent(null); setDirty(false)
    })
  }
  function openManual(w: Workflow) {
    setPath("")
    setSample({ title: "Example", kind: filters[w.trigger]?.[0] || "", category: "Other", amount: "10.00",
      date: new Date().toISOString().slice(0, 10), id: "" })
    if (w.trigger === "creative.document.saved") {
      studioApi<{ documents: { id: string; title: string; kind: string }[] }>("creative/documents")
        .then(d => setDocuments(d.documents)).catch(e => setError(e.message))
    }
    setManual(w)
  }
  function run(w: Workflow, file = "", payload: unknown = {}) {
    if (!window.confirm("Run this workflow now? Its actions may copy files or create a report.")) return
    void act(async () => {
      await studioApi(`automation/workflows/${w.id}/run`, "POST", { path: file, payload })
      setManual(null); setPath(""); setTab("history")
    })
  }
  return <section className="mx-auto max-w-[1500px] space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="flex items-center gap-2 text-2xl font-semibold"><WorkflowIcon className="size-6" /> Automation Studio</h2>
      <p className="text-sm text-muted-foreground">Connect RKHS events to local actions.</p></div>
      <Button onClick={() => choose(draft())}><Plus /> New workflow</Button></div>
    <div className="flex gap-1 rounded-xl border bg-muted/40 p-1">
      <Button variant={tab === "workflows" ? "secondary" : "ghost"} onClick={() => setTab("workflows")}><GitBranch /> Workflows</Button>
      <Button variant={tab === "history" ? "secondary" : "ghost"} onClick={() => setTab("history")}><History /> Run history</Button>
      <Button variant={tab === "inbox" ? "secondary" : "ghost"} onClick={() => setTab("inbox")}>Inbox ({notices.filter(n => !n.read).length})</Button>
    </div>
    {error && <p role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
    {tab === "workflows" && <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="space-y-2 rounded-xl border bg-card p-3"><h3 className="px-2 py-1 font-semibold">Workflows</h3>
        {!workflows.length && <p className="px-2 text-sm text-muted-foreground">Create your first workflow.</p>}
        {!workflows.length && <div className="space-y-1 border-t pt-2"><p className="px-2 text-xs text-muted-foreground">Start from a template</p>
          {recipes.map(r => <Button key={r.name} variant="ghost" size="sm" className="w-full justify-start" onClick={() => choose({
            ...draft(), name: r.name, trigger: r.trigger, extension: r.extension || "", kind_filter: r.filter || "", actions: r.actions.map(a => ({ ...a })),
          })}><Plus />{r.name}</Button>)}</div>}
        {workflows.map(w => <button key={w.id} className={cn("flex w-full items-center gap-2 rounded-lg p-2 text-left text-sm hover:bg-muted", current?.id === w.id && "bg-muted")} onClick={() => choose(w)}>
          <span className={cn("size-2 shrink-0 rounded-full", w.enabled ? "bg-emerald-500" : "bg-zinc-400")} /><span className="truncate">{w.name}</span></button>)}
      </aside>
      {!current ? <div className="flex min-h-64 flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-muted-foreground"><GitBranch className="size-8" />Select or create a workflow</div> :
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3">
            <Input className="min-w-40 flex-1" aria-label="Workflow name" placeholder="Workflow name" value={current.name} maxLength={200} onChange={e => patch({ name: e.target.value })} />
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={current.enabled} onChange={e => patch({ enabled: e.target.checked })} /> Enabled</label>
            <Button disabled={busy || !dirty || !current.name.trim()} onClick={save}><Check /> Save</Button>
            <Button variant="outline" disabled={!current.id || dirty || busy} onClick={() => {
              if (schedules.includes(current.trigger)) run(current)
              else openManual(current)
            }}><Play /> Run</Button>
            <Button variant="ghost" size="icon" aria-label="Delete workflow" onClick={remove}><Trash2 /></Button>
          </div>
          <div className="mx-auto max-w-2xl space-y-0">
            <Node icon={Zap} title="Trigger" caption="When this happens">
              <Select value={current.trigger} onValueChange={v => {
                const trigger = v as Trigger
                patch({ trigger, kind_filter: "", min_cents: 0, actions: current.actions.filter(a => allowed(trigger).includes(a.type)).length ?
                  current.actions.filter(a => allowed(trigger).includes(a.type)) : [{ type: "activity.log" }] })
              }}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>
                {Object.entries(triggerLabels).map(([v, label]) => <SelectItem key={v} value={v}>{label}</SelectItem>)}
              </SelectContent></Select>
              {current.trigger === "storage.file.uploaded" && <label className="mt-3 grid gap-1 text-sm">File extension filter (optional)
                <Input placeholder=".pdf" value={current.extension} onChange={e => patch({ extension: e.target.value })} /></label>}
              {filters[current.trigger] && <label className="mt-3 grid gap-1 text-sm">Event type
                <Select value={current.kind_filter ? "topic:" + current.kind_filter : "all"} onValueChange={v => patch({ kind_filter: v === "all" ? "" : v.slice(6) })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">Any</SelectItem>
                    {filters[current.trigger]?.map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent>
                </Select></label>}
              {current.trigger === "news.article.matched" && <label className="mt-3 grid gap-1 text-sm">Matching News topic
                <Select value={current.kind_filter || "all"} onValueChange={v => patch({ kind_filter: v === "all" ? "" : v })}>
                  <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="all">Any topic</SelectItem>
                    {current.kind_filter && !newsTopics.some(t => t.name === current.kind_filter) && <SelectItem value={"topic:" + current.kind_filter}>{current.kind_filter} (missing)</SelectItem>}
                    {Array.from(new Set(newsTopics.map(t => t.name))).map(name => <SelectItem key={name} value={"topic:" + name}>{name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </label>}
              {current.trigger === "finance.transaction.created" && <label className="mt-3 grid gap-1 text-sm">Minimum amount
                <Input type="number" min="0" step="0.01" value={(current.min_cents || 0) / 100} onChange={e => patch({ min_cents: Math.round(Number(e.target.value) * 100) })} /></label>}
              {schedules.includes(current.trigger) && <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {current.trigger === "schedule.weekly" && <label className="grid gap-1 text-sm">Day<Select value={String(current.weekday)} onValueChange={v => patch({ weekday: Number(v) })}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                  <SelectContent>{weekdays.map((d, i) => <SelectItem key={d} value={String(i)}>{d}</SelectItem>)}</SelectContent></Select></label>}
                {current.trigger === "schedule.monthly" && <label className="grid gap-1 text-sm">Day of month<Input type="number" min={1} max={31} value={current.monthday || 1} onChange={e => patch({ monthday: Number(e.target.value) })} /></label>}
                <label className="grid gap-1 text-sm">Time<Input type="time" value={current.time} onChange={e => patch({ time: e.target.value })} /></label>
                <label className="grid gap-1 text-sm sm:col-span-2">Time zone<Input value={current.timezone} onChange={e => patch({ timezone: e.target.value })} /></label>
              </div>}
            </Node>
            {current.actions.map((a, i) => <div key={i}>
              <Connector />
              <Node icon={Settings2} title={`Action ${i + 1}`} caption="Then do this">
                <div className="flex flex-wrap items-center gap-1">
                  <Select value={a.type} onValueChange={v => actionPatch(i, { type: v as ActionType, folder: "",
                    ...(v === "notification.inbox" ? { message: current.trigger === "news.article.matched" ? newsMessageTemplate : "{title}", sound: "topic" } : {}) })}>
                    <SelectTrigger className="min-w-44 flex-1"><SelectValue /></SelectTrigger><SelectContent>
                      {allowed(current.trigger).map(v => <SelectItem key={v} value={v}>{actionLabels[v]}</SelectItem>)}
                    </SelectContent></Select>
                  <Button variant="ghost" size="icon-sm" disabled={i === 0} aria-label="Move action up" onClick={() => reorder(i, -1)}><ArrowUp /></Button>
                  <Button variant="ghost" size="icon-sm" disabled={i === current.actions.length - 1} aria-label="Move action down" onClick={() => reorder(i, 1)}><ArrowDown /></Button>
                  <Button variant="ghost" size="icon-sm" disabled={current.actions.length === 1} aria-label="Remove action" onClick={() => patch({ actions: current.actions.filter((_, n) => n !== i) })}><Trash2 /></Button>
                </div>
                {a.type === "planner.create_task" && <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm">Task title<Input value={a.title ?? "Follow up: {title}"} onChange={e => actionPatch(i, { title: e.target.value })} /></label>
                  <label className="grid gap-1 text-sm">Due in days<Input type="number" min={0} max={365} value={a.days ?? 1} onChange={e => actionPatch(i, { days: Number(e.target.value) })} /></label>
                  <label className="grid gap-1 text-sm sm:col-span-2">Task time zone<Input value={current.timezone} onChange={e => patch({ timezone: e.target.value })} /></label>
                </div>}
                {a.type === "notification.inbox" && <div className="mt-3 grid gap-3">
                  <label className="grid gap-1 text-sm">Message template
                    <textarea className="min-h-28 rounded-lg border bg-background p-2 font-mono text-sm" maxLength={500}
                      value={a.message ?? "{title}"}
                      onChange={e => actionPatch(i, { message: e.target.value })} />
                  </label>
                  {current.trigger === "news.article.matched" && <>
                    <p className="text-xs text-muted-foreground">Fields include {"{title}, {summary}, {category}, {kind}, {source}, {url}"}. Templates without {"{summary}"} receive an automatic excerpt and source.</p>
                    <Button className="justify-self-start" variant="outline" size="sm" onClick={() => actionPatch(i, { message: newsMessageTemplate })}>Use news template</Button>
                  </>}
                  <div className="grid gap-1 text-sm">Notification sound
                    <div className="flex flex-wrap gap-2">
                      <Select value={a.sound || "topic"} onValueChange={v => actionPatch(i, { sound: v as Action["sound"] })}>
                        <SelectTrigger aria-label="Notification sound" className="min-w-40 flex-1"><SelectValue /></SelectTrigger>
                        <SelectContent><SelectItem value="topic">{current.trigger === "news.article.matched" ? "Use topic sound" : "Default chime"}</SelectItem>
                          {notificationSounds.map(sound => <SelectItem key={sound} value={sound}>{soundLabels[sound]}</SelectItem>)}
                        </SelectContent>
                      </Select>
                      <Button variant="outline" size="sm" onClick={() => {
                        const sound = a.sound && a.sound !== "topic" ? a.sound : newsTopics.find(t => t.name === current.kind_filter)?.sound || "chime"
                        playNotificationSound(sound as NotificationSound, 0, true)
                      }}>Preview sound</Button>
                    </div>
                  </div>
                  <div className="grid gap-1 text-sm">Message preview
                    <pre className="whitespace-pre-wrap break-words rounded-lg border bg-muted/40 p-3 text-xs">{previewMessage(
                      a.message ?? "{title}",
                      current.trigger === "news.article.matched", current.kind_filter || "")}</pre>
                  </div>
                </div>}
                {a.type === "storage.copy" && <label className="mt-3 grid gap-1 text-sm">Destination folder in Storage<Input placeholder="Documents/Sorted" value={a.folder || ""} onChange={e => actionPatch(i, { folder: e.target.value })} /></label>}
              </Node>
            </div>)}
            <div className="pt-3"><Button variant="outline" disabled={current.actions.length >= 10} onClick={() => patch({ actions: [...current.actions, { type: "activity.log" }] })}><Plus /> Add action</Button></div>
          </div>
        </div>}
    </div>}
    {tab === "history" && <div className="divide-y rounded-xl border bg-card">
      {!runs.length && <p className="p-4 text-sm text-muted-foreground">No workflow runs yet.</p>}
      {runs.map(r => <div key={r.id} className="flex flex-wrap items-start gap-3 p-3">
        <Clock className="mt-1 size-4 text-muted-foreground" /><div className="min-w-0 flex-1">
          <div className="font-medium">{r.name} <span className={cn("ml-1 text-xs", r.state === "failed" ? "text-destructive" : "text-muted-foreground")}>{r.state}</span></div>
          <div className="text-xs text-muted-foreground">{new Date(r.created * 1000).toLocaleString()}</div>
          {r.results.map((s, i) => <p key={i} className="mt-1 break-all text-sm">{s}</p>)}
          {r.error && <p className="text-sm text-destructive">{r.error}</p>}
        </div>
        {r.state === "failed" && <Button variant="outline" size="sm" disabled={busy} onClick={() => void act(async () => { await studioApi("automation/runs/retry", "POST", { id: r.id }) })}><RotateCcw /> Retry</Button>}
      </div>)}
    </div>}
    {tab === "inbox" && <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <NotificationSoundControl />
        <label className="flex items-center gap-2 text-sm">News topic
          <Select value={inboxTopic ? "topic:" + inboxTopic : "all"} onValueChange={v => setInboxTopic(v === "all" ? "" : v.slice(6))}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All notifications</SelectItem>
              {Array.from(new Set(newsTopics.map(t => t.name))).map(name => <SelectItem key={name} value={"topic:" + name}>{name}</SelectItem>)}
            </SelectContent>
          </Select>
        </label>
      </div>
      <div className="divide-y rounded-xl border bg-card">
      {!notices.filter(n => !inboxTopic || n.topic === inboxTopic).length && <p className="p-4 text-sm text-muted-foreground">No notifications for this selection.</p>}
      {notices.filter(n => !inboxTopic || n.topic === inboxTopic).map(n => <div key={n.id} className="flex items-center gap-3 p-3"><div className="flex-1"><p className={cn("whitespace-pre-line text-sm", !n.read && "font-semibold")}>{n.message}</p>
        {n.url && <a className="text-xs text-primary underline" href={n.url} target="_blank" rel="noreferrer">Read article</a>}
        <p className="text-xs text-muted-foreground">{new Date(n.created * 1000).toLocaleString()}</p></div>
        {!n.read && <Button variant="outline" size="sm" onClick={() => void act(async () => { await studioApi(`automation/notifications/${n.id}/read`, "POST") })}>Mark read</Button>}</div>)}
      </div>
    </div>}
    <Dialog open={!!manual} onOpenChange={o => { if (!o) setManual(null) }}><DialogContent>
      <DialogHeader><DialogTitle>Test workflow</DialogTitle><DialogDescription>Provide a sample event. Actions will run against local data.</DialogDescription></DialogHeader>
      {manual?.trigger === "storage.file.uploaded" ? <Input value={path} placeholder="Documents/paper.pdf" onChange={e => setPath(e.target.value)} /> : <div className="space-y-2">
        {manual?.trigger === "creative.document.saved" && <label className="grid gap-1 text-sm">Creative document
          <Select value={sample.id} onValueChange={id => { const d = documents.find(x => x.id === id); if (d) setSample(s => ({ ...s, id, title: d.title, kind: d.kind })) }}>
            <SelectTrigger className="w-full"><SelectValue placeholder="Select a saved document" /></SelectTrigger>
            <SelectContent>{documents.map(d => <SelectItem key={d.id} value={d.id}>{d.title}</SelectItem>)}</SelectContent></Select></label>}
        <label className="grid gap-1 text-sm">Title<Input value={sample.title} onChange={e => setSample(s => ({ ...s, title: e.target.value }))} /></label>
        {manual?.trigger === "news.article.matched" && <label className="grid gap-1 text-sm">Topic
          <Input value={sample.category} onChange={e => setSample(s => ({ ...s, category: e.target.value, kind: e.target.value }))} /></label>}
        {manual && filters[manual.trigger] && manual.trigger !== "creative.document.saved" && <label className="grid gap-1 text-sm">Type
          <Select value={sample.kind} onValueChange={kind => setSample(s => ({ ...s, kind }))}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{filters[manual.trigger]?.map(k => <SelectItem key={k} value={k}>{k}</SelectItem>)}</SelectContent></Select></label>}
        {manual?.trigger === "finance.transaction.created" && <>
          <label className="grid gap-1 text-sm">Category<Input value={sample.category} onChange={e => setSample(s => ({ ...s, category: e.target.value }))} /></label>
          <label className="grid gap-1 text-sm">Amount<Input type="number" min="0" step=".01" value={sample.amount} onChange={e => setSample(s => ({ ...s, amount: e.target.value }))} /></label>
          <label className="grid gap-1 text-sm">Date<Input type="date" value={sample.date} onChange={e => setSample(s => ({ ...s, date: e.target.value }))} /></label></>}
      </div>}
      <DialogFooter><Button disabled={busy || (manual?.trigger === "storage.file.uploaded" && !path.trim()) ||
        (manual?.trigger === "creative.document.saved" && !sample.id)} onClick={() => {
          if (manual) run(manual, path.trim(), { ...sample, cents: Math.round(Number(sample.amount) * 100) })
        }}><ArrowDownToLine /> Run</Button></DialogFooter>
    </DialogContent></Dialog>
  </section>
}

function Node({ icon: Icon, title, caption, children }: { icon: typeof Zap; title: string; caption: string; children: React.ReactNode }) {
  return <div className="rounded-xl border bg-card p-4">
    <div className="mb-3 flex items-center gap-3"><div className="rounded-lg bg-primary/10 p-2 text-primary"><Icon className="size-5" /></div>
      <div><h3 className="font-semibold">{title}</h3><p className="text-xs text-muted-foreground">{caption}</p></div></div>{children}
  </div>
}
function Connector() { return <div aria-hidden className="mx-auto h-6 w-px bg-border" /> }
