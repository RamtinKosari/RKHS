"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { Clock, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { flushReadingTimes, localDay } from "@/lib/bookshelf-reading-time"

type Period = "day" | "week" | "month" | "year"
const PERIODS: { key: Period; label: string; count: number }[] = [
  { key: "day", label: "Daily", count: 7 },
  { key: "week", label: "Weekly", count: 8 },
  { key: "month", label: "Monthly", count: 12 },
  { key: "year", label: "Yearly", count: 5 },
]

function startOf(date: Date, period: Period): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12)
  if (period === "week") d.setDate(d.getDate() - (d.getDay() + 6) % 7)
  if (period === "month") d.setDate(1)
  if (period === "year") { d.setMonth(0, 1) }
  return d
}
function shift(date: Date, period: Period, amount: number): Date {
  const d = new Date(date)
  if (period === "day") d.setDate(d.getDate() + amount)
  if (period === "week") d.setDate(d.getDate() + amount * 7)
  if (period === "month") d.setMonth(d.getMonth() + amount)
  if (period === "year") d.setFullYear(d.getFullYear() + amount)
  return d
}
function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number)
  return new Date(y, m - 1, d, 12)
}
function duration(ms: number): string {
  const seconds = Math.floor(ms / 1000)
  if (seconds < 60) return `${seconds}s`
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`
}
function label(date: Date, period: Period): string {
  if (period === "year") return String(date.getFullYear())
  if (period === "month") return date.toLocaleDateString(undefined, { month: "short", year: "2-digit" })
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

export default function ReadingTimeStats() {
  const [daily, setDaily] = useState<Record<string, number>>({})
  const [period, setPeriod] = useState<Period>("day")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const refresh = useCallback(async () => {
    try {
      await flushReadingTimes()
      const res = await fetch("/api/bookshelf/reading-time", { cache: "no-store" })
      if (!res.ok) throw new Error("Could not load reading time")
      const data = await res.json()
      setDaily(data.daily ?? {})
      setError("")
    } catch { setError("Could not load reading time. Please retry.") }
    finally { setLoading(false) }
  }, [])
  useEffect(() => { void Promise.resolve().then(refresh) }, [refresh])

  const series = useMemo(() => {
    const now = new Date()
    const result = {} as Record<Period, { key: string; label: string; ms: number }[]>
    for (const p of PERIODS) {
      const current = startOf(now, p.key)
      const totals = new Map<string, number>()
      for (const [day, ms] of Object.entries(daily)) {
        const key = localDay(startOf(parseDay(day), p.key))
        totals.set(key, (totals.get(key) ?? 0) + ms)
      }
      result[p.key] = Array.from({ length: p.count }, (_, i) => {
        const date = shift(current, p.key, i - p.count + 1)
        const key = localDay(date)
        return { key, label: label(date, p.key), ms: totals.get(key) ?? 0 }
      })
    }
    return result
  }, [daily])
  const max = Math.max(1, ...series[period].map((p) => p.ms))

  return <section className="space-y-3 rounded-xl border border-zinc-200 dark:border-zinc-800 p-4">
    <div className="flex items-center justify-between gap-2">
      <h2 className="font-semibold flex items-center gap-2"><Clock className="size-4" /> Reading time</h2>
      <Button size="sm" variant="ghost" disabled={loading} onClick={() => { setLoading(true); void refresh() }}>
        <RefreshCw className="size-3.5" /> Refresh
      </Button>
    </div>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
      {PERIODS.map((p) => <button key={p.key} onClick={() => setPeriod(p.key)}
        aria-pressed={period === p.key}
        className={`rounded-lg border p-3 text-left ${period === p.key ? "border-emerald-500" : "border-zinc-200 dark:border-zinc-800"}`}>
        <span className="text-xs text-zinc-500">{p.label}</span>
        <span className="block font-semibold tabular-nums">{loading ? "…" : duration(series[p.key].at(-1)?.ms ?? 0)}</span>
      </button>)}
    </div>
    <div className="space-y-2">
      <p className="text-xs text-zinc-500">{PERIODS.find((p) => p.key === period)?.label} history</p>
      <div className="flex items-end gap-1 h-32" role="list" aria-label="Reading time history">
        {series[period].map((p) => <div key={p.key} role="listitem" className="flex flex-1 min-w-0 h-full flex-col justify-end items-center gap-1"
          title={`${p.label}: ${duration(p.ms)}`}>
          <div className="w-full max-w-12 rounded-t bg-emerald-500/80" style={{ height: `${p.ms / max * 85}%` }} />
          <span className="text-[9px] text-zinc-500 truncate max-w-full">{p.label}</span>
          <span className="sr-only">{duration(p.ms)}</span>
        </div>)}
      </div>
    </div>
    <p className="text-xs text-zinc-500">Counts time while the PDF reader is visible and focused. Pauses after five minutes without activity. Weeks start Monday.</p>
  </section>
}
