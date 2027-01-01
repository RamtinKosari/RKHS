export type PlannerKind = "task" | "event" | "study"
export type PlannerStatus = "todo" | "doing" | "done"
export type Priority = "urgent" | "high" | "normal" | "low"
export type Project = { id: string; name: string; color: string; description: string }
export const priorities: Priority[] = ["urgent", "high", "normal", "low"]
export const plannerColors = [
  { name: "Indigo", value: "#6366f1" }, { name: "Blue", value: "#3b82f6" },
  { name: "Cyan", value: "#0891b2" }, { name: "Green", value: "#16a34a" },
  { name: "Amber", value: "#d97706" }, { name: "Orange", value: "#ea580c" },
  { name: "Rose", value: "#e11d48" }, { name: "Purple", value: "#9333ea" },
]
export type PlannerLink = { type: "book" | "note"; id: string; label: string }
export type PlannerItem = {
  id: string
  title: string
  kind: PlannerKind
  start: string
  end: string | null
  due: string | null
  timezone: string
  recurrence: "none" | "daily" | "weekly" | "monthly" | "yearly"
  until: string | null
  reminder: number | null
  status: PlannerStatus
  description: string
  links: PlannerLink[]
  priority: Priority
  color: string | null
  project_id: string | null
  rank: number
}
export type Entry = { key: string; start: string; end: string | null; due: string | null; item: PlannerItem; status: PlannerStatus }
export type Session = { id: string; item_id: string | null; label: string; kind: "task" | "study" | "other"; started: number; stopped: number | null }

export function compareTasks(a: PlannerItem, b: PlannerItem) {
  return priorities.indexOf(a.priority) - priorities.indexOf(b.priority) ||
    a.rank - b.rank || a.start.localeCompare(b.start) || a.id.localeCompare(b.id)
}

export function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}
export function localStamp(date: Date) {
  return `${dayKey(date)}T${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
}
export function addDays(date: Date, count: number) {
  const d = new Date(date)
  d.setDate(d.getDate() + count)
  return d
}
export function midnight(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}
export function weekStart(date: Date) {
  return addDays(midnight(date), -((date.getDay() + 6) % 7))
}
export function duration(seconds: number) {
  const minutes = Math.floor(Math.max(0, seconds) / 60)
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`
}
export async function plannerApi<T>(path: string, method = "GET", data?: unknown): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/planner${path}`, {
      method, cache: "no-store",
      ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
    })
  } catch {
    throw new Error("Cannot reach RKHS. Check that the frontend and backend are running.")
  }
  let body: { error?: string } & Record<string, unknown>
  try {
    const parsed: unknown = await response.json()
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error()
    body = parsed as typeof body
  } catch {
    throw new Error(`The Planner backend returned an invalid response (HTTP ${response.status}). Check that the RKHS backend is running on port 5000 and try again.`)
  }
  if (!response.ok) throw new Error(body.error || `Planner request failed (${response.status})`)
  return body as T
}
