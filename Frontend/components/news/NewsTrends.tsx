"use client"

import { useEffect, useState } from "react"
import { TrendingUp, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { studioApi } from "@/lib/studio-api"
import { newsDate } from "@/lib/news"

type Trend = { id: number; name: string; color: string; current: number; previous: number; sources: number; series: number[] }
type Report = { days: number; dates: string[]; start: string; previous_start: string; total: number; current_total: number; topics: Trend[] }
type Period = { start: string; end: string }
type Detail = { total: number; sources: { source: string; count: number }[]; items: {
  id: string; title: string; source: string; published: number; date_inferred: boolean; date_only?: boolean
}[] }
const today = () => new Date().toISOString().slice(0, 10)
const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10)

function TrendDetails({ topic, period, preview = false, onOpen }: {
  topic: number; period: Period; preview?: boolean; onOpen: (id: string) => void
}) {
  const [detail, setDetail] = useState<Detail | null>(null)
  const [error, setError] = useState("")
  const [more, setMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  function url(offset = 0) {
    return "news/trends/details?" + new URLSearchParams({ topic: String(topic), ...period, offset: String(offset) })
  }
  useEffect(() => {
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      studioApi<Detail>("news/trends/details?" + new URLSearchParams({ topic: String(topic), ...period }), "GET", undefined, controller.signal)
        .then(d => { setDetail(d); setMore(d.items.length < d.total) })
        .catch(e => { if (!controller.signal.aborted) setError(e.message) })
    }, preview ? 180 : 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [topic, period, preview])
  async function loadMore() {
    if (!detail) return
    setLoadingMore(true)
    try {
      const next = await studioApi<Detail>(url(detail.items.length))
      setDetail(old => old && ({ ...old, items: [...old.items, ...next.items] }))
      setMore(detail.items.length + next.items.length < next.total)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load articles") }
    finally { setLoadingMore(false) }
  }
  return <div className={preview ? "rounded-lg border bg-muted/40 p-3 text-xs" : "space-y-3 rounded-lg border bg-muted/30 p-3"}>
    <p className="font-medium">{period.start === period.end ? period.start : period.start + " – " + period.end} · UTC</p>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : !detail ? <p className="text-xs text-muted-foreground">Loading details…</p> : <>
      <p className="text-sm">{detail.total} matching {detail.total === 1 ? "article" : "articles"}</p>
      {detail.sources.length > 0 && <p className="text-xs text-muted-foreground">Sources · {detail.sources.slice(0, preview ? 3 : 10).map(s => s.source + " (" + s.count + ")").join(" · ")}</p>}
      {detail.items.length > 0 ? <div className="space-y-1">
        {detail.items.slice(0, preview ? 3 : undefined).map(a => <div key={a.id} className="text-sm">
          {preview ? <span>{a.title}</span> : <button className="text-left hover:underline" onClick={() => onOpen(a.id)}>{a.title}</button>}
          <span className="ml-1 text-xs text-muted-foreground">· {a.source}</span>
          <span className="block text-xs text-muted-foreground">{a.date_inferred ? "First seen " : ""}{newsDate(a.published, a.date_only)}</span>
        </div>)}
      </div> : <p className="text-xs text-muted-foreground">No matching articles were indexed for this period. Feed coverage may be incomplete.</p>}
      {!preview && more && <Button size="sm" variant="outline" disabled={loadingMore} onClick={() => void loadMore()}>Load more</Button>}
    </>}
    {preview && <p className="text-muted-foreground">Select the bar to keep these details open.</p>}
  </div>
}

function TrendCard({ trend: t, dates, onTopic, onOpen }: {
  trend: Trend; dates: string[]; onTopic: (id: number) => void; onOpen: (id: string) => void
}) {
  const [hover, setHover] = useState<number | null>(null)
  const [focusIndex, setFocusIndex] = useState(dates.length - 1)
  const [period, setPeriod] = useState<Period | null>(null)
  const [rangeMode, setRangeMode] = useState(false)
  const [anchor, setAnchor] = useState<number | null>(null)
  const [draftStart, setDraftStart] = useState("")
  const [draftEnd, setDraftEnd] = useState("")
  const change = t.current - t.previous, max = Math.max(1, ...t.series)
  function pin(start: string, end: string) {
    setPeriod({ start, end }); setDraftStart(start); setDraftEnd(end); setHover(null)
  }
  function select(i: number, shift: boolean) {
    if ((rangeMode || shift) && anchor === null) { setAnchor(i); pin(dates[i], dates[i]); return }
    if ((rangeMode || shift) && anchor !== null) {
      pin(dates[Math.min(anchor, i)], dates[Math.max(anchor, i)]); setAnchor(null); setRangeMode(false); return
    }
    setAnchor(null); pin(dates[i], dates[i])
  }
  return <div className="space-y-3 rounded-xl border bg-card p-4">
    <div className="flex items-center justify-between gap-2"><button className="font-semibold hover:underline" onClick={() => onTopic(t.id)}>{t.name}</button>
      <span className={"rounded-full px-2 py-1 text-xs " + (change > 0 ? "bg-emerald-500/15 text-emerald-500" : "bg-secondary text-muted-foreground")}>
        {change > 0 ? "+" : ""}{change} articles</span></div>
    <div className="relative" onMouseLeave={() => setHover(null)}>
    <div className="overflow-x-auto">
      <div className="flex h-24 items-end gap-1" style={{ minWidth: Math.max(0, dates.length * 7) + "px" }}
        aria-label={"Daily publication counts for " + t.name} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setHover(null) }}>
        {t.series.map((n, i) => <button key={dates[i]} type="button" aria-label={dates[i] + ", " + n + " articles"}
          tabIndex={i === focusIndex ? 0 : -1}
          onMouseEnter={() => setHover(i)} onFocus={() => { setHover(i); setFocusIndex(i) }}
          onKeyDown={e => {
            const next = e.key === "ArrowRight" ? Math.min(dates.length - 1, i + 1) : e.key === "ArrowLeft" ? Math.max(0, i - 1)
              : e.key === "Home" ? 0 : e.key === "End" ? dates.length - 1 : -1
            if (next >= 0) { e.preventDefault(); e.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus() }
          }} onClick={e => select(i, e.shiftKey)}
          className={"group flex h-full min-w-0 flex-1 items-end rounded-sm outline-offset-2 focus-visible:outline focus-visible:outline-2 " +
            (anchor === i ? "ring-2 ring-ring" : "")}>
          <span className="w-full rounded-t transition-opacity group-hover:opacity-100" style={{
            height: Math.max(3, n / max * 100) + "%", backgroundColor: t.color,
            opacity: period && dates[i] >= period.start && dates[i] <= period.end ? 1 : n ? 0.75 : 0.2
          }} />
        </button>)}
      </div>
    </div>
    {hover !== null && <div className="pointer-events-none absolute left-0 right-0 top-full z-20 mt-1 rounded-lg bg-popover shadow-lg">
      <TrendDetails key={"hover-" + dates[hover]} topic={t.id} period={{ start: dates[hover], end: dates[hover] }} preview onOpen={onOpen} />
    </div>}
    </div>
    <p className="text-xs text-muted-foreground">{t.current} this period · {t.previous} previous · {t.sources} sources</p>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant={rangeMode ? "secondary" : "outline"} onClick={() => { setRangeMode(!rangeMode); setAnchor(null) }}>
        {rangeMode ? "Cancel range selection" : "Select period"}</Button>
      <span className="text-xs text-muted-foreground">{rangeMode ? anchor === null ? "Choose the first bar" : "Choose the last bar" : "Or Shift-click two bars"}</span>
    </div>
    {period && <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-xs">From<Input type="date" value={draftStart} max={draftEnd || today()} onChange={e => setDraftStart(e.target.value)} /></label>
        <label className="grid gap-1 text-xs">Through<Input type="date" value={draftEnd} min={draftStart} max={today()} onChange={e => setDraftEnd(e.target.value)} /></label>
        <Button size="sm" variant="outline" disabled={!draftStart || !draftEnd || draftStart > draftEnd || draftEnd > today()}
          onClick={() => pin(draftStart, draftEnd)}>Apply</Button>
        <Button size="icon-sm" variant="ghost" aria-label="Close period details" onClick={() => { setPeriod(null); setAnchor(null); setRangeMode(false) }}><X /></Button>
      </div>
      <TrendDetails key={period.start + "/" + period.end} topic={t.id} period={period} onOpen={onOpen} />
    </div>}
  </div>
}

export default function NewsTrends({ onTopic, onOpen }: { onTopic: (id: number) => void; onOpen: (id: string) => void }) {
  const [preset, setPreset] = useState(7)
  const [custom, setCustom] = useState<Period | null>(null)
  const [start, setStart] = useState(daysAgo(6))
  const [end, setEnd] = useState(today())
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState("")
  const rangeTooLong = !!start && !!end && (Date.parse(end) - Date.parse(start)) / 86400000 >= 366
  useEffect(() => {
    const controller = new AbortController()
    const params = custom ? new URLSearchParams(custom) : new URLSearchParams({ days: String(preset) })
    studioApi<Report>("news/trends?" + params, "GET", undefined, controller.signal)
      .then(setReport).catch(e => { if (!controller.signal.aborted) setError(e.message) })
    return () => controller.abort()
  }, [preset, custom])
  return <div className="space-y-4">
    <div><h2 className="flex items-center gap-2 text-lg font-semibold"><TrendingUp className="size-5" /> Trend Detection</h2>
      <p className="text-sm text-muted-foreground">Hover over a bar to see its articles and sources. Select bars to inspect a period.</p></div>
    <div className="flex flex-wrap items-end gap-2">
      {[7, 30].map(n => <Button key={n} size="sm" variant={!custom && preset === n ? "secondary" : "outline"}
        onClick={() => { setError(""); setCustom(null); setPreset(n) }}>{n} days</Button>)}
      <label className="grid gap-1 text-xs">From<Input type="date" value={start} max={end || today()} onChange={e => setStart(e.target.value)} /></label>
      <label className="grid gap-1 text-xs">Through<Input type="date" value={end} min={start} max={today()} onChange={e => setEnd(e.target.value)} /></label>
      <Button size="sm" variant={custom ? "secondary" : "outline"} disabled={!start || !end || start > end || end > today() || rangeTooLong}
        onClick={() => { setError(""); setCustom({ start, end }) }}>Apply dates</Button>
    </div>
    {rangeTooLong && <p className="text-xs text-muted-foreground">Choose up to 366 days.</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!report ? <p className="text-sm text-muted-foreground">Loading trends…</p> : <>
      <p className="text-xs text-muted-foreground">Current period starts {report.start} · Previous starts {report.previous_start} · UTC days. {report.current_total} indexed articles in the current period.</p>
      <div className="grid gap-3 xl:grid-cols-2">{report.topics.map(t =>
        <TrendCard key={t.id + "/" + report.start + "/" + report.dates[report.dates.length - 1]} trend={t} dates={report.dates} onTopic={onTopic} onOpen={onOpen} />)}</div>
      <p className="text-xs text-muted-foreground">Counts show indexed topic matches. Source coverage, duplicate stories and partial days can affect peaks and lows.</p>
    </>}
  </div>
}
