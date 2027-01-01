"use client"

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { Bell, BookOpen, CalendarDays, Check, CheckSquare, ChevronLeft, ChevronRight, Clock, Columns3, FileText, FolderKanban, GraduationCap, ListChecks, Play, Plus, Square, Timer, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { BookItem } from "@/lib/bookshelf-types"
import { addDays, compareTasks, dayKey, duration, localStamp, midnight, plannerApi, weekStart, type Entry, type PlannerKind, type PlannerItem, type PlannerLink, type PlannerStatus, type Priority, type Project, type Session } from "@/lib/planner"
import PlannerEditor from "./planner/PlannerEditor"
import PlannerStats from "./planner/PlannerStats"
import PlannerSkeleton from "./planner/PlannerSkeleton"
import PlannerProjects from "./planner/PlannerProjects"

const subscribeToBrowser = () => () => {}
const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
const browserPermission = () => "Notification" in window ? Notification.permission : "unsupported"

type View = "day" | "week" | "month" | "board" | "projects" | "study" | "stats"
const columns: { id: PlannerStatus; label: string }[] = [
  { id: "todo", label: "To do" }, { id: "doing", label: "In progress" }, { id: "done", label: "Done" },
]
const views: { id: View; label: string; icon: typeof CalendarDays }[] = [
  { id: "day", label: "Day", icon: CalendarDays }, { id: "week", label: "Week", icon: CalendarDays },
  { id: "month", label: "Month", icon: CalendarDays }, { id: "board", label: "Board", icon: Columns3 },
  { id: "projects", label: "Projects", icon: FolderKanban },
  { id: "study", label: "Study", icon: GraduationCap }, { id: "stats", label: "Stats", icon: ListChecks },
]
const kindColor = { task: "#6366f1", event: "#9333ea", study: "#16a34a" }
function rangeFor(date: Date, view: View) {
  if (view === "day") return [midnight(date), midnight(date)]
  if (view === "month") {
    const first = weekStart(new Date(date.getFullYear(), date.getMonth(), 1))
    return [first, addDays(weekStart(new Date(date.getFullYear(), date.getMonth() + 1, 0)), 6)]
  }
  const first = weekStart(date)
  return [first, addDays(first, 6)]
}
function onDay(entry: Entry, day: Date) {
  const key = dayKey(day)
  const start = dayKey(new Date(entry.start))
  const end = entry.end ? dayKey(new Date(entry.end)) : start
  const due = entry.due ? dayKey(new Date(entry.due)) : start
  return (key >= start && key <= end) || key === due
}
function timerDuration(seconds: number) {
  const s = Math.floor(Math.max(0, seconds))
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`
}
function timeLabel(value: string) {
  return new Date(value).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
}
function titleFor(date: Date, view: View) {
  if (view === "day") return date.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
  if (view === "month") return date.toLocaleDateString(undefined, { month: "long", year: "numeric" })
  const a = weekStart(date), b = addDays(a, 6)
  return `${a.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${b.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`
}

export default function PlannerContent({ onOpenBook }: { onOpenBook: (id: string) => void }) {
  const [view, setView] = useState<View>("week")
  const [transitioning, setTransitioning] = useState(false)
  const transitionTimer = useRef<number | null>(null)
  useEffect(() => () => {
    if (transitionTimer.current !== null) window.clearTimeout(transitionTimer.current)
  }, [])
  function switchView(next: View) {
    if (next === view) return
    if (transitionTimer.current !== null) window.clearTimeout(transitionTimer.current)
    setView(next)
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setTransitioning(false)
      transitionTimer.current = null
      return
    }
    setTransitioning(true)
    transitionTimer.current = window.setTimeout(() => {
      setTransitioning(false)
      transitionTimer.current = null
    }, 240)
  }
  const [date, setDate] = useState(() => new Date())
  const zone = useSyncExternalStore(subscribeToBrowser, browserZone, () => "UTC")
  const [items, setItems] = useState<PlannerItem[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [moving, setMoving] = useState(false)
  const [expandedDay, setExpandedDay] = useState<Date | null>(null)
  const [entries, setEntries] = useState<Entry[]>([])
  const [sessions, setSessions] = useState<Session[]>([])
  const [books, setBooks] = useState<BookItem[]>([])
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState("")
  const [loadedKey, setLoadedKey] = useState("")
  const [editor, setEditor] = useState<{ item: PlannerItem | null; day: Date; kind?: PlannerKind; project?: string | null } | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [timerLabel, setTimerLabel] = useState("")
  const [manualOpen, setManualOpen] = useState(false)
  const [note, setNote] = useState<{ title: string; content: string } | null>(null)
  const [noteLoading, setNoteLoading] = useState(false)
  const permission = useSyncExternalStore(subscribeToBrowser, browserPermission, () => "default")
  const [permissionOverride, setPermissionOverride] = useState<string | null>(null)
  const notificationState = permissionOverride ?? permission
  const refresh = useCallback(() => setRevision(n => n + 1), [])
  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), sessions.some(s => s.stopped === null) ? 1000 : 30000)
    return () => window.clearInterval(tick)
  }, [sessions])
  useEffect(() => {
    let alive = true
    fetch("/api/bookshelf/library", { cache: "no-store" }).then(r => r.ok ? r.json() : null)
      .then(data => { if (alive && data) setBooks(data.items || []) }).catch(() => {})
    const timer = window.setInterval(() => {
      plannerApi<{ sessions: Session[] }>("/sessions").then(data => { if (alive) setSessions(data.sessions) }).catch(() => {})
    }, 30000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])
  const [first, last] = useMemo(() => rangeFor(date, view), [date, view])
  const firstKey = dayKey(first), lastKey = dayKey(last)
  const rangeKey = `${firstKey}:${lastKey}:${zone}`
  const requestKey = `${rangeKey}:${revision}`
  const loading = !loadedKey.startsWith(`${rangeKey}:`)
  useEffect(() => {
    let alive = true
    const query = new URLSearchParams({ start: firstKey, end: lastKey, timezone: zone })
    Promise.all([
      plannerApi<{ items: PlannerItem[]; entries: Entry[]; projects: Project[] }>(`/calendar?${query}`),
      plannerApi<{ sessions: Session[] }>("/sessions"),
    ]).then(([calendar, timers]) => {
      if (alive) { setItems(calendar.items); setEntries(calendar.entries); setProjects(calendar.projects || []); setSessions(timers.sessions); setError("") }
    }).catch((err: unknown) => { if (alive) setError(err instanceof Error ? err.message : "Could not load planner") })
      .finally(() => { if (alive) setLoadedKey(requestKey) })
    return () => { alive = false }
  }, [firstKey, lastKey, zone, requestKey])
  const active = sessions.find(s => s.stopped === null)
  const days = useMemo(() => Array.from({ length: Math.round((Date.UTC(last.getFullYear(), last.getMonth(), last.getDate()) - Date.UTC(first.getFullYear(), first.getMonth(), first.getDate())) / 86400000) + 1 }, (_, i) => addDays(first, i)), [first, last])
  async function action(fn: () => Promise<unknown>) {
    setError("")
    try { await fn(); refresh() } catch (err) { setError(err instanceof Error ? err.message : "Action failed") }
  }
  function move(direction: number) {
    if (view === "month") setDate(new Date(date.getFullYear(), date.getMonth() + direction, 1))
    else setDate(addDays(date, direction * (view === "day" ? 1 : 7)))
  }
  function status(entry: Entry, next: PlannerStatus) {
    void action(() => plannerApi(`/items/${entry.item.id}/status`, "POST", { key: entry.key, status: next }))
  }
  function startTimer(label: string, kind: Session["kind"], item_id?: string) {
    if (!label.trim()) return
    void action(async () => { await plannerApi("/sessions/start", "POST", { label, kind, item_id }); setTimerLabel("") })
  }
  async function openLink(link: PlannerLink) {
    if (link.type === "book") { onOpenBook(link.id); return }
    setNoteLoading(true)
    try {
      const response = await fetch(`/api/content?path=${encodeURIComponent(link.id)}`, { cache: "no-store" })
      if (!response.ok) throw new Error("Note could not be found")
      const data = await response.json()
      setNote({ title: link.label, content: data.content })
    } catch (err) { setError(err instanceof Error ? err.message : "Could not open note") }
    finally { setNoteLoading(false) }
  }
  const edit = (item: PlannerItem) => { setExpandedDay(null); setEditor({ item, day: date }) }
  const create = (day = date, kind: PlannerKind = "task") => setEditor({ item: null, day, kind })
  function itemColor(item: PlannerItem) {
    return item.color || projects.find(p => p.id === item.project_id)?.color || kindColor[item.kind]
  }
  function dayEntries(day: Date) {
    return entries.filter(e => onDay(e, day)).sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime() ||
      compareTasks(a.item, b.item))
  }
  async function moveTask(id: string, priority: Priority, before?: string) {
    if (moving) return
    const ids = items.filter(i => i.kind === "task" && i.priority === priority && i.id !== id).sort(compareTasks).map(i => i.id)
    const index = before ? ids.indexOf(before) : -1
    ids.splice(index < 0 ? ids.length : index, 0, id)
    setMoving(true); setError("")
    try { await plannerApi("/tasks/reorder", "POST", { priority, ids, moved: id }); refresh() }
    catch (e) { setError(e instanceof Error ? e.message : "Could not reorder tasks"); refresh() }
    finally { setMoving(false) }
  }
  const chip = (entry: Entry) => <div key={entry.item.id + entry.key}
    className={cn("group flex h-7 w-full min-w-0 items-center gap-1 rounded-md border-l-2 px-1.5 text-xs",
      entry.status === "done" && "opacity-60")} style={{ borderColor: itemColor(entry.item), backgroundColor: `color-mix(in srgb, ${itemColor(entry.item)} 12%, transparent)` }}>
    <button className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:underline" onClick={() => edit(entry.item)}
      title={`${entry.item.title} · ${timeLabel(entry.start)}`}>
      <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{new Date(entry.start).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false })}</span>
      <span className={cn("min-w-0 truncate font-medium", entry.status === "done" && "line-through")}>{entry.item.title}</span>
    </button>
    {entry.item.kind === "task" && <button className={cn("shrink-0 rounded p-0.5 opacity-100 focus:opacity-100 sm:opacity-0 sm:group-hover:opacity-100",
      entry.status === "done" && "opacity-100 text-emerald-500 sm:opacity-100")} aria-label={`${entry.status === "done" ? "Reopen" : "Complete"} ${entry.item.title}`}
      onClick={() => status(entry, entry.status === "done" ? "todo" : "done")}><Check className="size-3.5" /></button>}
  </div>
  const card = (entry: Entry) => <div key={entry.item.id + entry.key} style={{ borderLeftColor: itemColor(entry.item) }}
    className={cn("flex flex-wrap items-center gap-2 rounded-lg border border-l-4 bg-card px-2 py-1.5 text-sm", entry.status === "done" && "opacity-65")}>
    <button className="min-w-24 flex-1 text-left font-medium hover:underline" onClick={() => edit(entry.item)}>{entry.item.title}</button>
    <div className="text-xs text-muted-foreground">{timeLabel(entry.start)}{entry.due ? ` · Due ${new Date(entry.due).toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${timeLabel(entry.due)}` : ""}</div>
    <div className="flex flex-wrap items-center gap-1">
      {entry.item.kind === "task" && <Select value={entry.status} onValueChange={v => status(entry, v as PlannerStatus)}>
        <SelectTrigger size="sm"><SelectValue /></SelectTrigger><SelectContent>{columns.map(c => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}</SelectContent>
      </Select>}
      {entry.item.kind !== "event" && !active && <Button variant="ghost" size="icon-sm" aria-label="Start timer" onClick={() => startTimer(entry.item.title, entry.item.kind === "study" ? "study" : "task", entry.item.id)}><Play /></Button>}
      {entry.item.links.map(l => <Button key={l.type + l.id} variant="ghost" size="xs" onClick={() => void openLink(l)}>{l.type === "book" ? <BookOpen /> : <FileText />}<span className="max-w-24 truncate">{l.label}</span></Button>)}
    </div>
  </div>
  function calendarCell(d: Date, limit: number) {
    const list = dayEntries(d)
    return <div className="space-y-1">
      {list.slice(0, limit).map(chip)}
      {list.length > limit && <button className="rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={() => setExpandedDay(d)}>+ {list.length - limit} more</button>}
    </div>
  }
  const showBoard = () => {
    const tasks = items.filter(i => i.kind === "task" && i.recurrence === "none").map(item => ({
      item, key: item.start, status: item.status,
    }))
    const repeating = entries.filter(e => e.item.kind === "task" && e.item.recurrence !== "none")
    const all = [...tasks, ...repeating]
    return <div className="grid gap-3 md:grid-cols-3">{columns.map(col => <div key={col.id}
      onDragOver={e => e.preventDefault()} onDrop={e => {
        e.preventDefault()
        try {
          const payload = JSON.parse(e.dataTransfer.getData("application/json")) as { id: string; key: string }
          const target = all.find(t => t.item.id === payload.id && t.key === payload.key)
          if (target) void action(() => plannerApi(`/items/${target.item.id}/status`, "POST", { key: target.key, status: col.id }))
        } catch { /* Ignore unrelated drops. */ }
      }} className="min-h-48 rounded-xl border bg-muted/35 p-3">
      <h3 className="mb-3 flex items-center gap-2 font-semibold"><span className={cn("size-2 rounded-full", col.id === "todo" ? "bg-zinc-400" : col.id === "doing" ? "bg-blue-500" : "bg-emerald-500")} />{col.label}<span className="text-xs text-muted-foreground">{all.filter(t => t.status === col.id).length}</span></h3>
      <div className="space-y-1.5">{all.filter(t => t.status === col.id).sort((a, b) => compareTasks(a.item, b.item)).map(t => <div key={t.item.id + t.key} draggable onDragStart={e => e.dataTransfer.setData("application/json", JSON.stringify({ id: t.item.id, key: t.key }))}
        style={{ borderLeftColor: itemColor(t.item) }} className="rounded-lg border border-l-4 bg-card p-2">
        <button className="text-left font-medium hover:underline" onClick={() => edit(t.item)}>{t.item.title}</button>
        <p className="my-1 text-xs text-muted-foreground">{new Date(t.key).toLocaleDateString()} · <span className="capitalize">{t.item.priority}</span>{projects.find(p => p.id === t.item.project_id) ? ` · ${projects.find(p => p.id === t.item.project_id)?.name}` : ""}</p>
        <Select value={t.status} onValueChange={v => void action(() => plannerApi(`/items/${t.item.id}/status`, "POST", { key: t.key, status: v }))}>
          <SelectTrigger size="sm"><SelectValue /></SelectTrigger><SelectContent>{columns.map(c => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}</SelectContent>
        </Select>
      </div>)}</div>
    </div>)}</div>
  }
  return <section className="mx-auto max-w-[1600px] space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><CalendarDays className="size-6" /> Planner & Calendar</h2>
        <p className="mt-1 text-sm text-muted-foreground">Plan your time, organize tasks and track study sessions.</p></div>
      <div className="flex flex-wrap gap-2">
        {notificationState === "default" && <Button variant="outline" onClick={() => void Notification.requestPermission().then(setPermissionOverride).catch(() => setPermissionOverride("denied"))}><Bell /> Enable notifications</Button>}
        <Button onClick={() => create(date, view === "study" ? "study" : "task")}><Plus /> New item</Button>
      </div>
    </div>
    <div className="flex flex-wrap gap-1 rounded-xl border bg-muted/40 p-1">
      {views.map(v => <Button key={v.id} variant={view === v.id ? "secondary" : "ghost"} aria-pressed={view === v.id} onClick={() => switchView(v.id)}><v.icon />{v.label}</Button>)}
    </div>
    {error && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
      <span>{error}</span><Button variant="outline" size="sm" onClick={refresh}>Retry</Button>
    </div>}
    {active && <div className="flex flex-wrap items-center gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3">
      <Timer className="size-5 text-emerald-500" /><span className="flex-1 font-medium">{active.label}</span>
      <span className="font-mono tabular-nums">{timerDuration((now / 1000) - active.started)}</span>
      <Button variant="outline" onClick={() => void action(() => plannerApi(`/sessions/${active.id}/stop`, "POST"))}><Square /> Stop</Button>
    </div>}
    {(view === "day" || view === "week" || view === "month" || view === "board" || view === "study") &&
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button variant="outline" size="icon" aria-label="Previous period" onClick={() => move(-1)}><ChevronLeft /></Button>
          <Button variant="outline" size="icon" aria-label="Next period" onClick={() => move(1)}><ChevronRight /></Button>
          <Button variant="outline" onClick={() => setDate(new Date())}>Today</Button>
        </div>
        <h3 className="text-lg font-semibold">{titleFor(date, view)}</h3>
      </div>}
    {transitioning || loading ? <PlannerSkeleton view={view} /> : <div key={view} className="planner-view-enter space-y-5">
    {(view === "day" || view === "week") && <div className="overflow-x-auto rounded-xl border">
      <div className={cn("grid divide-x", view === "week" ? "min-w-[900px] grid-cols-7" : "grid-cols-1")}>
        {days.map(d => <div key={dayKey(d)} className="min-h-64">
          <div className={cn("flex items-center justify-between gap-1 border-b bg-muted/40 p-2", dayKey(d) === dayKey(new Date()) && "text-primary")}>
            <button className="text-left text-sm font-medium" onClick={() => { setDate(d); switchView("day") }}>{d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</button>
            <Button variant="ghost" size="icon-sm" aria-label={`Add item on ${dayKey(d)}`} onClick={() => create(d)}><Plus /></Button>
          </div>
          <div className="p-2">{view === "week" ? calendarCell(d, 5) : <div className="space-y-1.5">{dayEntries(d).map(card)}</div>}</div>
        </div>)}
      </div>
    </div>}
    {view === "month" && <div className="overflow-x-auto rounded-xl border">
      <div className="grid min-w-[700px] grid-cols-7">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map(d => <div key={d} className="border-b bg-muted/40 p-2 text-center text-xs font-medium">{d}</div>)}
        {days.map(d => <div key={dayKey(d)} className={cn("min-h-36 space-y-1 border-r border-b p-1.5", d.getMonth() !== date.getMonth() && "bg-muted/30 text-muted-foreground")}>
          <div className="flex items-center justify-between"><button className={cn("size-6 rounded-full text-xs", dayKey(d) === dayKey(new Date()) && "bg-primary text-primary-foreground")} onClick={() => { setDate(d); switchView("day") }}>{d.getDate()}</button>
            <Button variant="ghost" size="icon-xs" aria-label={`Add item on ${dayKey(d)}`} onClick={() => create(d)}><Plus /></Button></div>
          {calendarCell(d, 3)}
        </div>)}
      </div>
    </div>}
    {view === "board" && showBoard()}
    {view === "projects" && <PlannerProjects projects={projects} items={items} busy={moving} onRefresh={refresh} onEdit={edit}
      onCreate={project => setEditor({ item: null, day: date, kind: "task", project })}
      onMove={(id, priority, before) => void moveTask(id, priority, before)} />}
    {view === "study" && <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="flex items-center gap-2 font-semibold"><GraduationCap className="size-5" /> Study schedule</h3>
        {entries.filter(e => e.item.kind === "study").length ? entries.filter(e => e.item.kind === "study").map(e => <div key={e.item.id + e.key}>
          <p className="mb-1 text-xs text-muted-foreground">{new Date(e.start).toLocaleDateString()}</p>{card(e)}
        </div>) : <p className="text-sm text-muted-foreground">No study blocks this week.</p>}
        <Button variant="outline" onClick={() => create(date, "study")}><Plus /> Add schedule item</Button>
      </div>
      <div className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="flex items-center gap-2 font-semibold"><Clock className="size-5" /> Study timer</h3>
        <div className="flex gap-2"><Input placeholder="Session name" value={timerLabel} onChange={e => setTimerLabel(e.target.value)} />
          <Button disabled={!!active || !timerLabel.trim()} onClick={() => startTimer(timerLabel, "study")}><Play /> Start</Button></div>
        <p className="text-sm text-muted-foreground">Sessions continue across reloads. Stop the timer when you finish.</p>
      </div>
    </div>}
    {(view === "study" || view === "stats") && <div className="space-y-3 rounded-xl border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Time log</h3><Button variant="outline" onClick={() => setManualOpen(true)}><Plus /> Log time</Button></div>
      {sessions.length === 0 && <p className="text-sm text-muted-foreground">No sessions recorded yet.</p>}
      <div className="max-h-80 space-y-1 overflow-y-auto">{sessions.map(s => <div key={s.id} className="flex items-center gap-2 border-b py-2 text-sm">
        <div className="min-w-0 flex-1"><div className="truncate font-medium">{s.label}</div><div className="text-xs text-muted-foreground">{new Date(s.started * 1000).toLocaleString()} · {s.kind}</div></div>
        <span className="tabular-nums">{s.stopped === null ? "Running" : duration(s.stopped - s.started)}</span>
        {s.stopped !== null && <Button variant="ghost" size="icon-sm" aria-label="Delete time log" onClick={() => { if (window.confirm("Delete this time log?")) void action(() => plannerApi(`/sessions/${s.id}`, "DELETE")) }}><Trash2 /></Button>}
      </div>)}</div>
    </div>}
    {view === "stats" && <PlannerStats sessions={sessions} items={items} now={now} />}
    </div>}
    {editor && <PlannerEditor key={editor.item?.id ?? dayKey(editor.day)} item={editor.item} day={editor.day} zone={zone} books={books} projects={projects}
      initialProject={editor.project} initialKind={editor.kind}
      onClose={() => setEditor(null)} onSaved={() => { setEditor(null); refresh() }} />}
    <Dialog open={!!expandedDay} onOpenChange={o => { if (!o) setExpandedDay(null) }}><DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>{expandedDay?.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</DialogTitle>
        <DialogDescription>All items for this day</DialogDescription></DialogHeader>
      {expandedDay && <><div className="space-y-1.5">{dayEntries(expandedDay).map(card)}</div>
        <Button variant="outline" onClick={() => { create(expandedDay); setExpandedDay(null) }}><Plus /> Add item</Button></>}
    </DialogContent></Dialog>
    {manualOpen && <ManualLog onClose={() => setManualOpen(false)} onSave={async data => {
      await plannerApi("/sessions/manual", "POST", data); setManualOpen(false); refresh()
    }} />}
    <Dialog open={!!note} onOpenChange={open => { if (!open) setNote(null) }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{note?.title}</DialogTitle><DialogDescription>Linked Markdown note</DialogDescription></DialogHeader>
        <div className="space-y-2 text-sm [&_h1]:text-2xl [&_h2]:text-xl [&_li]:ml-5 [&_li]:list-disc [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-3 [&_a]:underline">
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{note?.content || ""}</ReactMarkdown>
        </div>
      </DialogContent>
    </Dialog>
    {noteLoading && <p className="text-sm text-muted-foreground">Opening note…</p>}
    <p className="text-xs text-muted-foreground">Reminders appear while RKHS is open in a browser. Desktop notifications depend on browser permission.</p>
  </section>
}

function ManualLog({ onClose, onSave }: { onClose: () => void; onSave: (data: unknown) => Promise<void> }) {
  const [label, setLabel] = useState("")
  const [kind, setKind] = useState<Session["kind"]>("study")
  const [end, setEnd] = useState(() => localStamp(new Date()))
  const [start, setStart] = useState(() => localStamp(new Date(Date.now() - 1800000)))
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  return <Dialog open onOpenChange={o => { if (!o && !busy) onClose() }}><DialogContent>
    <DialogHeader><DialogTitle>Log time</DialogTitle><DialogDescription>Add a completed session.</DialogDescription></DialogHeader>
    <form className="space-y-3" onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError("")
      try { await onSave({ label, kind, started: new Date(start).getTime() / 1000, stopped: new Date(end).getTime() / 1000 }) }
      catch (err) { setError(err instanceof Error ? err.message : "Could not save"); setBusy(false) }
    }}>
      <label className="grid gap-1 text-sm">Name<Input required maxLength={200} value={label} onChange={e => setLabel(e.target.value)} /></label>
      <label className="grid gap-1 text-sm">Type<Select value={kind} onValueChange={v => setKind(v as Session["kind"])}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>{["study", "task", "other"].map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent></Select></label>
      <label className="grid gap-1 text-sm">Start<Input required type="datetime-local" value={start} onChange={e => setStart(e.target.value)} /></label>
      <label className="grid gap-1 text-sm">End<Input required type="datetime-local" value={end} onChange={e => setEnd(e.target.value)} /></label>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={busy} type="submit"><CheckSquare /> Save log</Button>
    </form>
  </DialogContent></Dialog>
}
