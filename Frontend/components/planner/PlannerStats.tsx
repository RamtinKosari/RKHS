"use client"

import { useMemo } from "react"
import { Clock, BookOpen, CheckCircle2 } from "lucide-react"
import { addDays, dayKey, duration, midnight, weekStart, type Session, type PlannerItem } from "@/lib/planner"

export default function PlannerStats({ sessions, items, now }: { sessions: Session[]; items: PlannerItem[]; now: number }) {
  const stats = useMemo(() => {
    const today = midnight(new Date(now))
    const starts = [today, weekStart(today), new Date(today.getFullYear(), today.getMonth(), 1), new Date(today.getFullYear(), 0, 1)]
    const secondsIn = (from: Date, to: number) => sessions.reduce((sum, s) =>
      sum + Math.max(0, Math.min((s.stopped ?? now / 1000) * 1000, to) - Math.max(s.started * 1000, from.getTime())) / 1000, 0)
    const days = Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map(d => ({
      label: d.toLocaleDateString(undefined, { weekday: "short" }), key: dayKey(d),
      seconds: secondsIn(d, addDays(d, 1).getTime()),
    }))
    return { totals: starts.map(d => secondsIn(d, now)), days,
      study: sessions.filter(s => s.kind === "study").reduce((n, s) => n + Math.max(0, (s.stopped ?? now / 1000) - s.started), 0) }
  }, [sessions, now])
  const max = Math.max(1, ...stats.days.map(d => d.seconds))
  return <div className="space-y-5">
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {["Today", "This week", "This month", "This year"].map((label, i) => <div key={label} className="rounded-xl border bg-card p-4">
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Clock className="size-4" />{label}</div>
        <div className="mt-2 text-2xl font-semibold tabular-nums">{duration(stats.totals[i])}</div>
      </div>)}
    </div>
    <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      <div className="rounded-xl border bg-card p-5"><h3 className="font-semibold">Time tracked · last 7 days</h3>
        <div className="mt-5 flex h-48 items-end gap-3">
          {stats.days.map(d => <div key={d.key} className="flex h-full flex-1 flex-col items-center justify-end gap-2">
            <span className="text-xs text-muted-foreground">{duration(d.seconds)}</span>
            <div className="w-full max-w-16 rounded-t-md bg-primary/75" style={{ height: `${Math.max(2, d.seconds / max * 75)}%` }} />
            <span className="text-xs text-muted-foreground">{d.label}</span>
          </div>)}
        </div>
      </div>
      <div className="space-y-3">
        <div className="rounded-xl border bg-card p-4"><div className="flex items-center gap-2 text-sm text-muted-foreground"><BookOpen className="size-4" /> Study time</div>
          <div className="mt-2 text-xl font-semibold">{duration(stats.study)}</div></div>
        <div className="rounded-xl border bg-card p-4"><div className="flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="size-4" /> Completed tasks</div>
          <div className="mt-2 text-xl font-semibold">{items.filter(i => i.kind === "task" && i.status === "done").length}</div>
          <p className="text-xs text-muted-foreground">Non-repeating task status</p></div>
      </div>
    </div>
  </div>
}
