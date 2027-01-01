"use client"

import { useEffect, useState } from "react"
import { TrendingUp } from "lucide-react"
import { Button } from "@/components/ui/button"
import { studioApi } from "@/lib/studio-api"

type Trend = { id: number; name: string; color: string; current: number; previous: number; sources: number; series: number[] }
type Report = { days: number; dates: string[]; start: string; previous_start: string; total: number; current_total: number; topics: Trend[] }

export default function NewsTrends({ onTopic }: { onTopic: (id: number) => void }) {
  const [days, setDays] = useState(7)
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    studioApi<Report>("news/trends?days=" + days, "GET", undefined, controller.signal)
      .then(setReport).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [days])
  return <div className="space-y-4">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><TrendingUp className="size-5" /> Trend Detection</h2>
      <p className="text-sm text-muted-foreground">Compare topic activity in your locally indexed articles.</p></div>
    <div className="flex gap-2">{[7, 30].map(n => <Button key={n} size="sm" variant={days === n ? "secondary" : "outline"} onClick={() => { setError(""); setDays(n) }}>{n} days</Button>)}</div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!report ? <p className="text-sm text-muted-foreground">Loading trends…</p> : <>
      <p className="text-xs text-muted-foreground">Current period starts {report.start} · Previous starts {report.previous_start} · UTC days including today. {report.current_total} indexed articles in the current period.</p>
      <div className="grid gap-3 xl:grid-cols-2">{report.topics.map(t => {
        const change = t.current - t.previous, max = Math.max(1, ...t.series)
        return <div key={t.id} className="space-y-3 rounded-xl border bg-card p-4">
          <div className="flex items-center justify-between gap-2"><button className="font-semibold hover:underline" onClick={() => onTopic(t.id)}>{t.name}</button>
            <span className={"rounded-full px-2 py-1 text-xs " + (change > 0 ? "bg-emerald-500/15 text-emerald-500" : "bg-secondary text-muted-foreground")}>
              {change > 0 ? "+" : ""}{change} articles</span></div>
          <div className="flex h-20 items-end gap-1" aria-label="Daily publication counts">
            {t.series.map((n, i) => <div key={i} title={report.dates[i] + " · " + n} className="min-w-0 flex-1 rounded-t"
              style={{ height: Math.max(3, n / max * 100) + "%", backgroundColor: t.color, opacity: n ? 0.85 : 0.2 }} />)}
          </div>
          <p className="text-xs text-muted-foreground">{t.current} this period · {t.previous} previous · {t.sources} sources</p>
        </div>
      })}</div>
      <p className="text-xs text-muted-foreground">Counts use publication dates and enabled topic matches. Feed coverage, duplicate stories and the partial current day can affect comparisons.</p>
    </>}
  </div>
}
