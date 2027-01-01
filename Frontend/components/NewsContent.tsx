"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Activity, Archive, BookOpen, Bookmark, CircleDot, Cpu, FolderOpen, Layers, Newspaper, RefreshCw, Search, Settings2, Star, Radar, Boxes, Network, TrendingUp, FlaskConical, FolderHeart, Tags, Rss, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { studioApi } from "@/lib/studio-api"
import { cn } from "@/lib/utils"
import { type Article, type ArticlePage, type NewsOverview, type NewsRange, newsDate, rangeStart } from "@/lib/news"
import AdvancedAlerts from "./news/AdvancedAlerts"
import ModelUpdates from "./news/ModelUpdates"
import SourceHealth from "./news/SourceHealth"
import NewsReader from "./news/NewsReader"
import NewsManage from "./news/NewsManage"
import NewsStats from "./news/NewsStats"
import NewsImage from "./news/NewsImage"
import ResearchCollections from "./news/ResearchCollections"
import ExperimentQueue from "./news/ExperimentQueue"
import NewsTrends from "./news/NewsTrends"
import PaperNetwork from "./news/PaperNetwork"
import ModelExplorer from "./news/ModelExplorer"
import ResearchRadar from "./news/ResearchRadar"
import LinkedInLinkDialog from "./news/LinkedInLinkDialog"

type Section = "dashboard" | "technology" | "papers" | "unread" | "all" | "saved" | "favorites" | "offline" | "collections" | "topics" | "feeds" | "stats" | "settings" | "radar" | "models" | "network" | "trends" | "experiments" | "researchCollections" | "health" | "modelUpdates" | "alerts"
const sections: { id: Section; label: string; icon: typeof Newspaper }[] = [
  { id: "dashboard", label: "Dashboard", icon: Newspaper }, { id: "technology", label: "Technology", icon: Cpu },
  { id: "papers", label: "Papers", icon: BookOpen }, { id: "all", label: "All articles", icon: Layers },
  { id: "unread", label: "Unread", icon: CircleDot }, { id: "saved", label: "Saved", icon: Bookmark }, { id: "favorites", label: "Favorites", icon: Star },
  { id: "offline", label: "Offline", icon: Archive }, { id: "collections", label: "Collections", icon: FolderOpen },
  { id: "health", label: "Source Health", icon: Activity },
  { id: "alerts", label: "Advanced Alerts", icon: Radar },
  { id: "topics", label: "Topics", icon: Tags }, { id: "feeds", label: "Feeds", icon: Rss },
  { id: "researchCollections", label: "Research Collections", icon: FolderHeart },
  { id: "experiments", label: "Experiment Queue", icon: FlaskConical },
  { id: "trends", label: "Trends", icon: TrendingUp },
  { id: "network", label: "Paper Network", icon: Network },
  { id: "modelUpdates", label: "Model Updates", icon: Sparkles },
  { id: "models", label: "Model Explorer", icon: Boxes },
  { id: "radar", label: "Research Radar", icon: Radar },
  { id: "stats", label: "Statistics", icon: Activity }, { id: "settings", label: "Settings", icon: Settings2 },
]
export default function NewsContent() {
  const [section, setSection] = useState<Section>("dashboard")
  const [overview, setOverview] = useState<NewsOverview | null>(null)
  const [page, setPage] = useState<ArticlePage>({ items: [], total: 0 })
  const [top, setTop] = useState<Article[]>([])
  const [query, setQuery] = useState("")
  const [topic, setTopic] = useState("all")
  const [feed, setFeed] = useState("all")
  const [collection, setCollection] = useState("all")
  const [sort, setSort] = useState("latest")
  const [range, setRange] = useState<NewsRange>("7")
  const [venue, setVenue] = useState("all")
  const [offset, setOffset] = useState(0)
  const [networkPaper, setNetworkPaper] = useState<string | null>(null)
  const [article, setArticle] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [revision, setRevision] = useState(0)
  const signature = useRef("")
  const change = useCallback(() => setRevision(n => n + 1), [])
  const loadOverview = useCallback(async () => {
    try {
      const data = await studioApi<NewsOverview>("news")
      const sig = JSON.stringify([data.feeds, data.topics, data.collections, data.counts, data.retention_days, data.venues, data.show_images])
      if (signature.current && signature.current !== sig) setRevision(n => n + 1)
      signature.current = sig
      setOverview(data)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load News") }
  }, [])
  useEffect(() => {
    const initial = window.setTimeout(() => { void loadOverview() }, 0)
    const timer = window.setInterval(() => { void loadOverview() }, 20000)
    return () => { window.clearTimeout(initial); window.clearInterval(timer) }
  }, [loadOverview])
  const listSection = ["dashboard", "technology", "papers", "unread", "all", "saved", "favorites", "offline"].includes(section) || (section === "collections" && collection !== "all")
  useEffect(() => {
    if (!listSection) return
    let cancelled = false
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setLoading(true)
      const params = new URLSearchParams({ view: ["unread", "saved", "favorites", "offline"].includes(section) ? section : "all", sort, offset: String(offset) })
      if (section === "papers") params.set("category", "paper")
      if (section === "technology" || section === "dashboard") params.set("category", "technology")
      const since = rangeStart(range)
      if (since !== undefined) params.set("since", String(since))
      if (section === "papers" && venue !== "all") params.set("venue", venue)
      if (query.trim()) params.set("q", query.trim())
      if (topic !== "all") params.set("topic", topic)
      if (feed !== "all") params.set("feed", feed)
      if (section === "collections" && collection !== "all") params.set("collection", collection)
      try {
        const data = await studioApi<ArticlePage>("news/articles?" + params, "GET", undefined, controller.signal)
        if (!cancelled) { setPage(data); setError("") }
      } catch (e) { if (!cancelled) setError(e instanceof Error ? e.message : "Could not load articles") }
      finally { if (!cancelled) setLoading(false) }
    }, query ? 120 : 0)
    return () => { cancelled = true; controller.abort(); window.clearTimeout(timer) }
  }, [section, listSection, query, topic, feed, collection, sort, range, venue, offset, revision])
  useEffect(() => {
    if (section !== "dashboard") return
    let live = true
    studioApi<ArticlePage>("news/articles?sort=top&days=30").then(d => { if (live) setTop(d.items.filter(a => a.score !== null).slice(0, 5)) }).catch(() => {})
    return () => { live = false }
  }, [section, revision])
  function navigate(s: Section) { if (s === "network") setNetworkPaper(null); setSection(s); setQuery(""); setTopic("all"); setFeed("all"); setCollection("all"); setOffset(0); setSort("latest"); setVenue("all"); setRange(["dashboard", "technology", "papers"].includes(s) ? "7" : "all"); setError("") }
  async function refresh() {
    setRefreshing(true); setError("")
    try {
      const result = await studioApi<{ queued: boolean; message?: string }>("news/refresh", "POST")
      if (!result.queued) setError(result.message || "A refresh is already running.")
      await loadOverview(); change()
      window.setTimeout(() => { void loadOverview(); change() }, 3000)
    } catch (e) { setError(e instanceof Error ? e.message : "Refresh failed") }
    finally { setRefreshing(false) }
  }
  async function patchArticle(a: Article, patch: Partial<Article>) {
    try { await studioApi("news/articles/" + a.id, "PATCH", patch); change(); await loadOverview() }
    catch (e) { setError(e instanceof Error ? e.message : "Update failed") }
  }
  function selectTopic(id: number) {
    navigate(section === "papers" || section === "technology" ? section : "all")
    setTopic(String(id))
  }
  return <section className="mx-auto max-w-[1600px] space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight"><Newspaper className="size-6" /> News</h1>
        <p className="mt-1 text-sm text-muted-foreground">Your local reading desk for feeds, research and discoveries.</p></div>
      <div className="flex flex-wrap gap-2">
      <LinkedInLinkDialog onAdded={a => { change(); void loadOverview(); setArticle(a.id) }} />
      <Button variant="outline" disabled={refreshing} onClick={() => void refresh()}><RefreshCw className={cn("size-4", refreshing && "animate-spin")} /> Refresh feeds</Button>
      </div>
    </div>
    <div className="grid gap-5 lg:grid-cols-[190px_minmax(0,1fr)]">
      <nav aria-label="News sections" className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
        {sections.map(({ id, label, icon: Icon }) => <button key={id} onClick={() => navigate(id)}
          className={cn("flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors", section === id ? "bg-secondary font-medium text-secondary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
          <Icon className="size-4" />{label}</button>)}
      </nav>
      <div className="min-w-0 space-y-4">
        {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</div>}
        {!overview && !error && <p className="animate-pulse text-sm text-muted-foreground">Loading News…</p>}
        {overview && section === "dashboard" && <>
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {[["Unread", overview.counts.unread, "unread"], ["Saved", overview.counts.saved, "saved"], ["Offline", overview.counts.cached, "offline"], ["Sources", overview.feeds.filter(f => f.enabled).length, "feeds"]].map(([label, count, target]) =>
              <button key={label} onClick={() => navigate(target as Section)} className="rounded-xl border bg-card p-4 text-left hover:bg-muted">
                <div className="text-xs text-muted-foreground">{label}</div><div className="mt-1 text-2xl font-semibold">{count}</div>
              </button>)}
          </div>
          <div className="rounded-xl border bg-card p-4"><h2 className="mb-3 flex items-center gap-2 font-semibold"><Sparkles className="size-4" /> Followed topics</h2>
            <div className="flex flex-wrap gap-2">{overview.topics.filter(t => t.enabled).map(t => <button key={t.id} onClick={() => selectTopic(t.id)}
              className="rounded-full border px-3 py-1 text-xs hover:bg-muted"><span className="mr-2 inline-block size-2 rounded-full" style={{ backgroundColor: t.color }} />{t.name}</button>)}</div>
          </div>
          {top.length > 0 && <div className="rounded-xl border bg-card p-4"><h2 className="mb-3 font-semibold">Top community papers · 30 days</h2>
            <div className="grid gap-2">{top.map(a => <button className="flex items-start gap-3 rounded-lg p-2 text-left hover:bg-muted" key={a.id} onClick={() => setArticle(a.id)}>
              <span className="rounded-md bg-secondary px-2 py-1 text-xs">{a.score} ↑</span><span className="text-sm">{a.title}<span className="block text-xs text-muted-foreground">{a.date_inferred ? "First seen " : ""}{newsDate(a.published, a.date_only)}</span></span></button>)}</div></div>}
        </>}
        {overview && !listSection && ["feeds", "topics", "collections", "settings"].includes(section) &&
          <NewsManage section={section as "feeds" | "topics" | "collections" | "settings"} data={overview} onChange={() => { change(); void loadOverview() }}
            onCollection={id => { setCollection(String(id)); setOffset(0) }} onError={setError} />}
        {section === "modelUpdates" && <ModelUpdates />}
        {section === "alerts" && <AdvancedAlerts sources={overview?.feeds.map(f => f.name) ?? []} />}
        {section === "health" && <SourceHealth />}
        {section === "researchCollections" && <ResearchCollections onOpen={setArticle} />}
        {section === "experiments" && <ExperimentQueue />}
        {section === "trends" && <NewsTrends onTopic={selectTopic} onOpen={setArticle} />}
        {section === "network" && <PaperNetwork initial={networkPaper} />}
        {section === "models" && <ModelExplorer />}
        {section === "radar" && <ResearchRadar onOpen={setArticle} />}
        {section === "stats" && <NewsStats revision={revision} onError={setError} />}
        {listSection && overview && <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">{section === "dashboard" ? "Latest technology news" : section === "unread" ? "Unread articles" : section === "collections" ? overview.collections.find(c => String(c.id) === collection)?.name : sections.find(s => s.id === section)?.label}</h2>
            {section === "collections" && <Button variant="ghost" size="sm" onClick={() => setCollection("all")}>All collections</Button>}
          </div>
          <div className="flex flex-wrap gap-2">
            <div className="relative min-w-40 flex-1"><Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" />
              <Input className="pl-8" placeholder="Search articles…" value={query} onChange={e => { setLoading(true); setQuery(e.target.value); setOffset(0) }} /></div>
            <Select value={topic} onValueChange={v => { setTopic(v); setOffset(0) }}><SelectTrigger><SelectValue placeholder="Topic" /></SelectTrigger>
              <SelectContent><SelectItem value="all">All topics</SelectItem>{overview.topics.map(t => <SelectItem key={t.id} value={String(t.id)}>{t.name}</SelectItem>)}</SelectContent></Select>
            <Select value={feed} onValueChange={v => { setFeed(v); setOffset(0) }}><SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All sources</SelectItem>{overview.feeds.filter(f => section === "papers" ? f.category === "paper" : section === "technology" || section === "dashboard" ? f.category === "technology" : true).map(f => <SelectItem key={f.id} value={String(f.id)}>{f.name}</SelectItem>)}</SelectContent></Select>
            <Select value={range} onValueChange={v => { setRange(v as NewsRange); setOffset(0) }}><SelectTrigger aria-label="Publication date range"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="today">Today</SelectItem><SelectItem value="week">This week</SelectItem><SelectItem value="7">Last 7 days</SelectItem>
                <SelectItem value="30">Last 30 days</SelectItem><SelectItem value="90">Last 90 days</SelectItem><SelectItem value="all">All stored dates</SelectItem></SelectContent></Select>
            {section === "papers" && <Select value={venue} onValueChange={v => { setVenue(v); setOffset(0) }}><SelectTrigger aria-label="Journal or venue"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All journals / venues</SelectItem>{overview.venues.map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent></Select>}
            <Select value={sort} onValueChange={v => { setSort(v); setOffset(0) }}><SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="latest">Newest</SelectItem><SelectItem value="oldest">Oldest</SelectItem><SelectItem value="top">Top votes</SelectItem></SelectContent></Select>
          </div>
          <span role="status" className="sr-only">{loading && query ? "Searching articles" : ""}</span>
          {loading && !page.items.length ? <p className="animate-pulse text-sm text-muted-foreground">Loading articles…</p> :
            !page.items.length ? <div className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">No articles yet. Refresh your feeds or change the filters.</div> :
              <div className="space-y-2">{page.items.map(a => <article key={a.id} className="rounded-xl border bg-card p-4">
                <div className="flex flex-col gap-3 sm:flex-row">
                <div className="min-w-0 flex-1">
                <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  {!a.read && <span className="size-2 rounded-full bg-sky-500" />}<span className="font-medium">{a.source}</span><span>·</span><span>{a.date_inferred ? "First seen " : ""}{newsDate(a.published, a.date_only)}</span>
                  {a.score !== null && <span className="rounded bg-secondary px-1.5 py-0.5">{a.score} votes</span>}{a.cached && <Archive className="size-3.5" />}
                </div>
                <button onClick={() => setArticle(a.id)} className="text-left text-base font-semibold leading-snug hover:underline">{a.title}</button>
                {a.category === "paper" && (a.authors || a.venue) && <p className="mt-1 text-xs text-muted-foreground">{[a.authors, a.venue].filter(Boolean).join(" · ")}</p>}
                {a.summary && <p dir="auto" className="mt-1 line-clamp-2 text-sm text-muted-foreground">{a.summary}</p>}
                </div>
                {overview.show_images && <NewsImage key={a.image_url} article={a} className="h-28 w-full sm:h-24 sm:w-40" />}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1">
                  {a.topic_ids.map(id => { const t = overview.topics.find(x => x.id === id); return t && <button key={id} onClick={() => selectTopic(id)} className="rounded-full border px-2 py-0.5 text-xs"><span className="mr-1 inline-block size-1.5 rounded-full" style={{ backgroundColor: t.color }} />{t.name}</button> })}
                  <div className="ml-auto flex"><Button variant="ghost" size="icon-sm" aria-label={a.saved ? "Remove bookmark" : "Bookmark"} onClick={() => void patchArticle(a, { saved: !a.saved })}><Bookmark className={cn("size-4", a.saved && "fill-current")} /></Button>
                    <Button variant="ghost" size="icon-sm" aria-label={a.favorite ? "Remove favorite" : "Favorite"} onClick={() => void patchArticle(a, { favorite: !a.favorite })}><Star className={cn("size-4", a.favorite && "fill-amber-400 text-amber-400")} /></Button></div>
                </div>
              </article>)}</div>}
          {page.total > 40 && <div className="flex items-center justify-between text-sm"><Button variant="outline" disabled={!offset} onClick={() => setOffset(n => Math.max(0, n - 40))}>Previous</Button>
            <span className="text-muted-foreground">{offset + 1}–{Math.min(offset + 40, page.total)} of {page.total}</span>
            <Button variant="outline" disabled={offset + 40 >= page.total} onClick={() => setOffset(n => n + 40)}>Next</Button></div>}
        </>}
      </div>
    </div>
    {article && overview && <NewsReader key={article} id={article} onNetwork={id => { setArticle(null); setNetworkPaper(id); setSection("network") }} collections={overview.collections} showImages={overview.show_images} onClose={() => setArticle(null)} onChange={() => { change(); void loadOverview() }} />}
  </section>
}
