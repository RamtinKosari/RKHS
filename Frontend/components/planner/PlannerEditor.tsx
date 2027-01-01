"use client"

import { useState } from "react"
import { BookOpen, FileText, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { localStamp, plannerApi, priorities, type PlannerItem, type PlannerLink, type PlannerKind, type Priority, type Project } from "@/lib/planner"
import type { BookItem } from "@/lib/bookshelf-types"
import PlannerColorPicker from "./PlannerColorPicker"

type Draft = Omit<PlannerItem, "id">
export default function PlannerEditor({ item, day, zone, books, projects, initialProject, initialKind = "task", onClose, onSaved }: {
  item: PlannerItem | null; day: Date; zone: string; books: BookItem[]; projects: Project[]; initialProject?: string | null; initialKind?: PlannerKind; onClose: () => void; onSaved: () => void
}) {
  const [draft, setDraft] = useState<Draft>(() => {
    if (item) return { ...item }
    const start = new Date(day)
    start.setHours(9, 0, 0, 0)
    return { title: "", kind: initialKind, start: localStamp(start), end: null, due: null,
      timezone: zone, recurrence: "none", until: null, reminder: null, status: "todo", description: "", links: [],
      priority: "normal", color: null, project_id: initialProject ?? null, rank: 0 }
  })
  const [notePath, setNotePath] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const patch = (p: Partial<Draft>) => setDraft(d => ({ ...d, ...p }))
  const addLink = (link: PlannerLink) => {
    if (!draft.links.some(l => l.type === link.type && l.id === link.id) && draft.links.length < 20)
      patch({ links: [...draft.links, link] })
  }
  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError("")
    try {
      await plannerApi(item ? `/items/${item.id}` : "/items", item ? "PUT" : "POST", draft)
      onSaved()
    } catch (err) { setError(err instanceof Error ? err.message : "Could not save"); setBusy(false) }
  }
  async function remove() {
    if (!item || !window.confirm("Delete this item and all its occurrences?")) return
    setBusy(true)
    try { await plannerApi(`/items/${item.id}`, "DELETE"); onSaved() }
    catch (err) { setError(err instanceof Error ? err.message : "Could not delete"); setBusy(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle>{item ? "Edit planner item" : "New planner item"}</DialogTitle>
        <DialogDescription>{item?.recurrence !== "none" && item ? "Changes apply to the entire series." : "Schedule a task, event or study block."}</DialogDescription></DialogHeader>
      <form onSubmit={save} className="space-y-4">
        <label className="grid gap-1.5 text-sm">Title<Input required maxLength={200} value={draft.title} onChange={e => patch({ title: e.target.value })} placeholder="What are you planning?" /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1.5 text-sm">Type
            <Select value={draft.kind} onValueChange={v => patch({ kind: v as Draft["kind"] })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>
                <SelectItem value="task">Task</SelectItem><SelectItem value="event">Event</SelectItem><SelectItem value="study">Study</SelectItem>
              </SelectContent></Select>
          </label>
          <label className="grid gap-1.5 text-sm">Repeat
            <Select value={draft.recurrence} onValueChange={v => patch({ recurrence: v as Draft["recurrence"] })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>
                {["none", "daily", "weekly", "monthly", "yearly"].map(v => <SelectItem key={v} value={v}>{v[0].toUpperCase() + v.slice(1)}</SelectItem>)}
              </SelectContent></Select>
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm">Priority
            <Select value={draft.priority ?? "normal"} onValueChange={v => patch({ priority: v as Priority })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>
                {priorities.map(p => <SelectItem key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</SelectItem>)}
              </SelectContent></Select>
          </label>
          <label className="grid gap-1.5 text-sm">Project
            <Select value={draft.project_id ?? "none"} onValueChange={v => patch({ project_id: v === "none" ? null : v })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>
                <SelectItem value="none">No project</SelectItem>
                {projects.map(p => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
              </SelectContent></Select>
          </label>
        </div>
        <div className="grid gap-2 text-sm"><span>Color</span>
          <PlannerColorPicker value={draft.color ?? null} onChange={color => patch({ color })} allowAuto />
          <span className="text-xs text-muted-foreground">Auto uses the project color or item type.</span>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1.5 text-sm">Start<Input type="datetime-local" required value={draft.start} onChange={e => patch({ start: e.target.value })} /></label>
          <label className="grid gap-1.5 text-sm">End (optional)<Input type="datetime-local" value={draft.end ?? ""} onChange={e => patch({ end: e.target.value || null })} /></label>
          <label className="grid gap-1.5 text-sm">Deadline (optional)<Input type="datetime-local" value={draft.due ?? ""} onChange={e => patch({ due: e.target.value || null })} /></label>
          <label className="grid gap-1.5 text-sm">Time zone<Input required value={draft.timezone} onChange={e => patch({ timezone: e.target.value })} /></label>
          {draft.recurrence !== "none" && <label className="grid gap-1.5 text-sm">Repeat until (optional)<Input type="date" value={draft.until ?? ""} onChange={e => patch({ until: e.target.value || null })} /></label>}
          <label className="grid gap-1.5 text-sm">Reminder
            <Select value={draft.reminder === null ? "off" : String(draft.reminder)} onValueChange={v => patch({ reminder: v === "off" ? null : Number(v) })}>
              <SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>
                <SelectItem value="off">Off</SelectItem>
                {[0, 5, 10, 15, 30, 60, 1440, 10080].map(n => <SelectItem key={n} value={String(n)}>{n === 0 ? "At time" : n === 1440 ? "1 day before" : n === 10080 ? "1 week before" : `${n} min before`}</SelectItem>)}
              </SelectContent></Select>
          </label>
        </div>
        <label className="grid gap-1.5 text-sm">Description<textarea className="min-h-20 rounded-lg border border-input bg-background p-2" maxLength={12000} value={draft.description} onChange={e => patch({ description: e.target.value })} /></label>
        <div className="space-y-2">
          <div className="text-sm font-medium">Linked books and notes</div>
          {draft.links.map(l => <div key={l.type + l.id} className="flex items-center gap-2 rounded-md bg-muted px-2 py-1 text-sm">
            {l.type === "book" ? <BookOpen className="size-4" /> : <FileText className="size-4" />}
            <span className="min-w-0 flex-1 truncate">{l.label}</span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove link" onClick={() => patch({ links: draft.links.filter(x => x !== l) })}><Trash2 /></Button>
          </div>)}
          <Select value="" onValueChange={id => { const b = books.find(b => b.id === id); if (b) addLink({ type: "book", id: b.id, label: b.title }) }}>
            <SelectTrigger className="w-full"><SelectValue placeholder="Link a book from Bookshelf" /></SelectTrigger>
            <SelectContent>{books.map(b => <SelectItem key={b.id} value={b.id}>{b.title}</SelectItem>)}</SelectContent>
          </Select>
          <div className="flex gap-2"><Input value={notePath} onChange={e => setNotePath(e.target.value)} placeholder="Storage path to a .md note" />
            <Button type="button" variant="outline" disabled={!/\.md$/i.test(notePath.trim()) || notePath.includes("..") || notePath.startsWith("/")} onClick={() => {
              const id = notePath.trim(); addLink({ type: "note", id, label: id.split("/").pop() || id }); setNotePath("")
            }}><Plus /> Add</Button></div>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          {item && <Button type="button" variant="destructive" disabled={busy} onClick={remove}><Trash2 /> Delete</Button>}
          <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save item"}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
