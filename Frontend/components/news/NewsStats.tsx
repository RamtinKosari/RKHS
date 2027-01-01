"use client"

import { useEffect, useState } from "react"
import { studioApi } from "@/lib/studio-api"

type Stats = { daily: Record<string, number>; sources: { source: string; count: number }[] }
function day(d: Date) { return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-") }
function duration(s: number) {
  const m = Math.floor(s / 60)
  return m >= 60 ? Math.floor(m / 60) + "h " + (m % 60) + "m" : m + "m"
}
export default function NewsStats({ revision, onError }: { revision: number; onError: (e: string) => void }) {
  const [stats, setStats] = useState<Stats | null>(null)
  useEffect(() => {
    let live = true
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
    studioApi<Stats>("news/stats?timezone=" + encodeURIComponent(zone)).then(d => { if (live) setStats(d) })
      .catch(e => { if (live) onError(e.message) })
    return () => { live = false }
  }, [revision, onError])
  if (!stats) return <p className="text-sm text-muted-foreground">Loading reading statistics…</p>
  const now = new Date(), week = new Date(now), month = new Date(now.getFullYear(), now.getMonth(), 1)
  week.setDate(now.getDate() - (now.getDay() + 6) % 7)
  const year = new Date(now.getFullYear(), 0, 1)
  const sum = (from: string) => Object.entries(stats.daily).filter(([d]) => d >= from && d <= day(now)).reduce((n, [, s]) => n + s, 0)
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(now); d.setDate(now.getDate() - 13 + i); return { date: day(d), seconds: stats.daily[day(d)] || 0, label: d.toLocaleDateString(undefined, { weekday: "short" }) } })
  const max = Math.max(1, ...days.map(d => d.seconds))
  return <div className="space-y-4">
    <h2 className="text-lg font-semibold">Reading statistics</h2>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {[["Today", sum(day(now))], ["This week", sum(day(week))], ["This month", sum(day(month))], ["This year", sum(day(year))]].map(([label, seconds]) =>
        <div key={label} className="rounded-xl border bg-card p-4"><p className="text-xs text-muted-foreground">{label}</p><p className="mt-1 text-xl font-semibold">{duration(Number(seconds))}</p></div>)}
    </div>
    <div className="rounded-xl border bg-card p-4">
      <h3 className="font-semibold">Last 14 days</h3>
      <div className="mt-4 flex h-36 items-end gap-1">
        {days.map(d => <div key={d.date} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1" title={d.date + " · " + duration(d.seconds)}>
          <div className="w-full rounded-t bg-primary/70" style={{ height: Math.max(2, d.seconds / max * 100) + "%" }} /><span className="text-[9px] text-muted-foreground">{d.label}</span>
        </div>)}
      </div>
    </div>
    <div className="rounded-xl border bg-card p-4"><h3 className="mb-3 font-semibold">Most read sources</h3>
      {stats.sources.length ? stats.sources.map(s => <div key={s.source} className="flex justify-between border-t py-2 text-sm"><span>{s.source}</span><span className="text-muted-foreground">{s.count} articles</span></div>) :
        <p className="text-sm text-muted-foreground">Open articles to start tracking your reading.</p>}
    </div>
    <p className="text-xs text-muted-foreground">Time is recorded while the reader is open in a visible browser tab.</p>
  </div>
}
