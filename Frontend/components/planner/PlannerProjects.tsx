"use client"

import { useState } from "react"
import { ArrowDown, ArrowUp, Folder, FolderPlus, GripVertical, Pencil, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { compareTasks, plannerApi, priorities, type PlannerItem, type Priority, type Project } from "@/lib/planner"
import { cn } from "@/lib/utils"
import PlannerColorPicker from "./PlannerColorPicker"

export default function PlannerProjects({ projects, items, onRefresh, onEdit, onCreate, onMove, busy }: {
  projects: Project[]; items: PlannerItem[]; onRefresh: () => void; onEdit: (item: PlannerItem) => void
  onCreate: (project: string | null) => void; onMove: (id: string, priority: Priority, before?: string) => void; busy: boolean
}) {
  const [selected, setSelected] = useState("all")
  const [editing, setEditing] = useState<Project | null>(null)
  const [projectOpen, setProjectOpen] = useState(false)
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const project = projects.find(p => p.id === selected)
  const filter = project ? project.id : selected === "none" ? "none" : "all"
  const tasks = items.filter(i => i.kind === "task" && (filter === "all" ||
    (filter === "none" ? !i.project_id : i.project_id === filter))).sort(compareTasks)
  function openProject(p: Project | null) { setEditing(p); setError(""); setProjectOpen(true) }
  async function saveProject(name: string, color: string, description: string) {
    setSaving(true); setError("")
    try {
      const { project: saved } = await plannerApi<{ project: Project }>(editing ? `/projects/${editing.id}` : "/projects",
        editing ? "PUT" : "POST", { name, color, description })
      setSelected(saved.id); setProjectOpen(false); onRefresh()
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save project") }
    finally { setSaving(false) }
  }
  async function deleteProject() {
    if (!editing || !window.confirm("Delete this project? Its tasks will be kept without a project.")) return
    setSaving(true); setError("")
    try {
      await plannerApi(`/projects/${editing.id}`, "DELETE")
      setSelected("all"); setProjectOpen(false); onRefresh()
    } catch (e) { setError(e instanceof Error ? e.message : "Could not delete project") }
    finally { setSaving(false) }
  }
  function drop(e: React.DragEvent, priority: Priority, before?: string) {
    e.preventDefault(); e.stopPropagation()
    const id = e.dataTransfer.getData("application/x-rkhs-task")
    if (id && id !== before && items.some(i => i.id === id && i.kind === "task")) onMove(id, priority, before)
  }
  return <div className="grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
    <aside className="space-y-2 rounded-xl border bg-card p-3">
      <div className="flex items-center justify-between"><h3 className="font-semibold">Projects</h3>
        <Button size="icon-sm" variant="ghost" aria-label="New project" onClick={() => openProject(null)}><FolderPlus /></Button></div>
      {[{ id: "all", name: "All tasks", color: "" }, { id: "none", name: "No project", color: "" }, ...projects].map(p =>
        <button key={p.id} onClick={() => setSelected(p.id)} className={cn("flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-sm hover:bg-muted", filter === p.id && "bg-muted font-medium")}>
          {p.color ? <span className="size-3 rounded-full" style={{ backgroundColor: p.color }} /> : <Folder className="size-4 text-muted-foreground" />}
          <span className="min-w-0 flex-1 truncate">{p.name}</span>
          <span className="text-xs text-muted-foreground">{items.filter(i => i.kind === "task" &&
            (p.id === "all" || (p.id === "none" ? !i.project_id : i.project_id === p.id))).length}</span>
        </button>)}
      <Button variant="outline" className="w-full" onClick={() => openProject(null)}><Plus /> New project</Button>
    </aside>
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-card p-3">
        <div><h3 className="font-semibold">{project?.name ?? (filter === "none" ? "Unassigned tasks" : "All tasks")}</h3>
          {project?.description && <p className="text-sm text-muted-foreground">{project.description}</p>}
          <p className="text-xs text-muted-foreground">Drag tasks to reorder or change priority.</p></div>
        <div className="flex gap-2">
          {project && <Button variant="outline" size="sm" onClick={() => openProject(project)}><Pencil /> Edit</Button>}
          <Button size="sm" onClick={() => onCreate(project?.id ?? null)}><Plus /> Task</Button>
        </div>
      </div>
      {priorities.map(priority => {
        const group = tasks.filter(t => t.priority === priority)
        return <section key={priority} onDragOver={e => e.preventDefault()} onDrop={e => drop(e, priority)}
          className="rounded-xl border bg-muted/25 p-3">
          <h4 className="mb-2 flex items-center gap-2 text-sm font-semibold capitalize">
            <span className={cn("size-2 rounded-full", priority === "urgent" ? "bg-rose-500" : priority === "high" ? "bg-amber-500" : priority === "normal" ? "bg-blue-500" : "bg-zinc-400")} />
            {priority} <span className="text-xs font-normal text-muted-foreground">{group.length}</span>
          </h4>
          <div className="space-y-1">
            {group.map((t, index) => {
              const p = projects.find(p => p.id === t.project_id)
              return <div key={t.id} draggable={!busy} onDragStart={e => e.dataTransfer.setData("application/x-rkhs-task", t.id)}
                onDragOver={e => e.preventDefault()} onDrop={e => drop(e, priority, t.id)}
                className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-2 py-1.5">
                <GripVertical className="size-4 shrink-0 cursor-grab text-muted-foreground" />
                <button className="min-w-24 flex-1 truncate text-left text-sm font-medium hover:underline" onClick={() => onEdit(t)}>{t.title}</button>
                {p && <span className="max-w-28 truncate rounded-full border px-2 py-0.5 text-xs" style={{ borderColor: p.color, color: p.color }}>{p.name}</span>}
                <span className="text-xs text-muted-foreground">{t.status === "doing" ? "In progress" : t.status === "done" ? "Done" : "To do"}</span>
                <Select value={t.priority} disabled={busy} onValueChange={v => onMove(t.id, v as Priority)}>
                  <SelectTrigger size="sm" aria-label={`Priority for ${t.title}`}><SelectValue /></SelectTrigger>
                  <SelectContent>{priorities.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent>
                </Select>
                <Button variant="ghost" size="icon-sm" aria-label={`Move ${t.title} up`} disabled={busy || index === 0}
                  onClick={() => onMove(t.id, priority, group[index - 1].id)}><ArrowUp /></Button>
                <Button variant="ghost" size="icon-sm" aria-label={`Move ${t.title} down`} disabled={busy || index === group.length - 1}
                  onClick={() => onMove(t.id, priority, group[index + 2]?.id)}><ArrowDown /></Button>
              </div>
            })}
            {!group.length && <p className="py-2 text-xs text-muted-foreground">Drop a task here</p>}
          </div>
        </section>
      })}
    </div>
    {projectOpen && <ProjectDialog project={editing} busy={saving} error={error} onClose={() => setProjectOpen(false)}
      onSave={saveProject} onDelete={deleteProject} />}
  </div>
}

function ProjectDialog({ project, busy, error, onClose, onSave, onDelete }: {
  project: Project | null; busy: boolean; error: string; onClose: () => void
  onSave: (name: string, color: string, description: string) => void; onDelete: () => void
}) {
  const [name, setName] = useState(project?.name ?? "")
  const [color, setColor] = useState(project?.color ?? "#6366f1")
  const [description, setDescription] = useState(project?.description ?? "")
  return <Dialog open onOpenChange={o => { if (!o && !busy) onClose() }}><DialogContent>
    <DialogHeader><DialogTitle>{project ? "Edit project" : "New project"}</DialogTitle>
      <DialogDescription>Group related tasks under a project.</DialogDescription></DialogHeader>
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); if (name.trim()) onSave(name, color, description) }}>
      <label className="grid gap-1 text-sm">Name<Input required maxLength={100} value={name} onChange={e => setName(e.target.value)} /></label>
      <label className="grid gap-1 text-sm">Description<textarea className="rounded-md border bg-background p-2" maxLength={2000}
        value={description} onChange={e => setDescription(e.target.value)} /></label>
      <div className="grid gap-2 text-sm">Color<PlannerColorPicker value={color} onChange={v => { if (v) setColor(v) }} /></div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>{project && <Button type="button" variant="destructive" disabled={busy} onClick={onDelete}><Trash2 /> Delete</Button>}
        <Button type="submit" disabled={busy || !name.trim()}>{busy ? "Saving…" : "Save project"}</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>
}
