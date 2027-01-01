"use client"

import { useEffect, useRef, useState } from "react"
import { Archive, Bookmark, ExternalLink, Languages, Maximize2, Minimize2, NotebookPen, Network, Radar, Star, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { studioApi } from "@/lib/studio-api"
import { type Article, type Collection, type Highlight, newsDate, arxivPdf } from "@/lib/news"
import { cn } from "@/lib/utils"
import ResearchCollectionPicker from "./ResearchCollectionPicker"
import NewsTranslation from "./NewsTranslation"
import NewsImage from "./NewsImage"

const colors: Record<Highlight["color"], string> = {
  yellow: "bg-yellow-300 text-zinc-950", green: "bg-emerald-300 text-zinc-950",
  blue: "bg-sky-300 text-zinc-950", pink: "bg-pink-300 text-zinc-950",
}
type Selection = { start: number; end: number; text: string }

export default function NewsReader({ id, collections, showImages, onClose, onChange, onNetwork }: {
  id: string; onNetwork: (id: string) => void; collections: Collection[]; showImages: boolean; onClose: () => void; onChange: () => void
}) {
  const [article, setArticle] = useState<Article | null>(null)
  const [note, setNote] = useState("")
  const [venue, setVenue] = useState("")
  const [error, setError] = useState("")
  const [tracked, setTracked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [wide, setWide] = useState(false)
  const [tab, setTab] = useState<"read" | "notes" | "translate">("read")
  const [selection, setSelection] = useState<Selection | null>(null)
  const [color, setColor] = useState<Highlight["color"]>("yellow")
  const [comment, setComment] = useState("")
  const contentRef = useRef<HTMLDivElement>(null)
  const changed = useRef(onChange)
  useEffect(() => { changed.current = onChange }, [onChange])
  useEffect(() => {
    let live = true
    studioApi<{ article: Article }>("news/articles/" + id).then(async d => {
      if (!live) return
      setArticle(d.article); setNote(d.article.note || ""); setVenue(d.article.venue || "")
      if (d.article.category === "paper") {
        void studioApi<{ items: { article_id: string }[] }>("news/radar").then(r => {
          if (live) setTracked(r.items.some(w => w.article_id === id))
        }).catch(() => {})
      }
      if (!d.article.read) {
        try {
          const result = await studioApi<{ article: Article }>("news/articles/" + id, "PATCH", { read: true })
          if (live) { setArticle(result.article); changed.current() }
        } catch (e) { if (live) setError(e instanceof Error ? e.message : "Could not mark as read") }
      }
    }).catch(e => { if (live) setError(e.message) })
    let last = document.visibilityState === "visible" ? Date.now() : 0
    function flush() {
      if (!last) return
      const now = Date.now()
      const seconds = Math.min(300, Math.floor((now - last) / 1000))
      if (seconds >= 1) {
        void fetch("/api/news/reading", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ article_id: id, seconds }), keepalive: true }).catch(() => {})
        last = now
      }
    }
    function visibility() {
      if (document.visibilityState === "hidden") { flush(); last = 0 }
      else last = Date.now()
    }
    const timer = window.setInterval(flush, 30000)
    document.addEventListener("visibilitychange", visibility)
    window.addEventListener("pagehide", flush)
    return () => { live = false; flush(); window.clearInterval(timer); document.removeEventListener("visibilitychange", visibility); window.removeEventListener("pagehide", flush) }
  }, [id])
  async function patch(data: Partial<Article>) {
    setBusy(true); setError("")
    try {
      const result = await studioApi<{ article: Article }>("news/articles/" + id, "PATCH", data)
      setArticle(result.article)
      if (data.note !== undefined) setNote(result.article.note || "")
      if (data.venue !== undefined) setVenue(result.article.venue || "")
      changed.current()
      return true
    } catch (e) { setError(e instanceof Error ? e.message : "Update failed"); return false }
    finally { setBusy(false) }
  }
  async function cache() {
    setBusy(true); setError("")
    try { const result = await studioApi<{ article: Article }>("news/articles/" + id + "/cache", "POST"); setArticle(result.article); changed.current() }
    catch (e) { setError(e instanceof Error ? e.message : "Could not cache article") }
    finally { setBusy(false) }
  }
  function capture() {
    const sel = window.getSelection(), node = contentRef.current
    if (!sel || !node || sel.isCollapsed || !sel.rangeCount) return
    const range = sel.getRangeAt(0)
    if (!node.contains(range.startContainer) || !node.contains(range.endContainer)) return
    const before = document.createRange()
    before.selectNodeContents(node); before.setEnd(range.startContainer, range.startOffset)
    const start = Array.from(before.toString()).length
    const text = sel.toString()
    if (text) { setSelection({ start, end: start + Array.from(text).length, text }); setComment("") }
  }
  async function addHighlight() {
    if (!selection || !article) return
    const existing = article.highlights || []
    if (existing.some(h => h.start < selection.end && selection.start < h.end)) {
      setError("This selection overlaps an existing highlight. Remove it first."); return
    }
    if (await patch({ highlights: [...existing, { start: selection.start, end: selection.end, color, comment }] })) {
      setSelection(null); window.getSelection()?.removeAllRanges()
    }
  }
  async function trackPaper() {
    setBusy(true); setError("")
    try { await studioApi("news/radar", "POST", { article_id: id }); setTracked(true) }
    catch (e) { setError(e instanceof Error ? e.message : "Could not track paper") }
    finally { setBusy(false) }
  }
  async function removeLink() {
    if (!window.confirm("Remove this LinkedIn link and its notes from News?")) return
    setBusy(true); setError("")
    try { await studioApi("news/links/" + id, "DELETE"); changed.current(); onClose() }
    catch (e) { setError(e instanceof Error ? e.message : "Could not remove link") }
    finally { setBusy(false) }
  }
  async function membership(collectionId: number) {
    if (!article) return
    setBusy(true); setError("")
    try {
      await studioApi("news/collections/" + collectionId + "/articles/" + id,
        article.collection_ids.includes(collectionId) ? "DELETE" : "PUT")
      const d = await studioApi<{ article: Article }>("news/articles/" + id)
      setArticle(d.article); changed.current()
    } catch (e) { setError(e instanceof Error ? e.message : "Collection update failed") }
    finally { setBusy(false) }
  }
  const content = article?.body || article?.summary || ""
  const characters = Array.from(content)
  let cursor = 0
  const fragments: React.ReactNode[] = []
  for (const [i, h] of [...(article?.highlights || [])].sort((a, b) => a.start - b.start).entries()) {
    if (h.start < cursor || h.end > characters.length) continue
    fragments.push(characters.slice(cursor, h.start).join(""))
    fragments.push(<mark key={i} title={h.comment || "Highlight"} className={cn("rounded-sm", colors[h.color])}>{characters.slice(h.start, h.end).join("")}</mark>)
    cursor = h.end
  }
  fragments.push(characters.slice(cursor).join(""))
  return <Dialog open onOpenChange={open => { if (!open && (!article || (note === (article.note || "") && venue === (article.venue || "")) || window.confirm("Discard unsaved changes?"))) onClose() }}>
    <DialogContent className={cn("flex max-h-[92dvh] flex-col gap-3 overflow-hidden sm:max-w-4xl", wide && "!top-0 !left-0 !h-dvh !max-h-none !w-screen !max-w-none !translate-x-0 !translate-y-0 !rounded-none")}>
      <DialogHeader className="pr-10">
        <DialogTitle className="text-xl">{article?.title || "Article reader"}</DialogTitle>
        <DialogDescription>{article ? article.source + " · " + (article.date_inferred ? "First seen " : "Published ") + newsDate(article.published, article.date_only) : "Loading article…"}</DialogDescription>
      </DialogHeader>
      {error && <p role="alert" className="rounded-lg bg-destructive/10 p-2 text-sm text-destructive">{error}</p>}
      {article && <>
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void patch({ saved: !article.saved })}><Bookmark className={cn("size-4", article.saved && "fill-current")} />{article.saved ? "Saved" : "Save"}</Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void patch({ favorite: !article.favorite })}><Star className={cn("size-4", article.favorite && "fill-amber-400 text-amber-400")} /> Favorite</Button>
          {!article.manual && <Button size="sm" variant="outline" disabled={busy || article.cached} onClick={() => void cache()}><Archive className="size-4" />{article.cached ? "Available offline" : "Cache article"}</Button>}
          {!!article.manual && <Button size="sm" variant="outline" disabled={busy} onClick={() => void removeLink()}><Trash2 className="size-4" /> Remove link</Button>}
          <ResearchCollectionPicker kind="article" reference={id} />
          {article.category === "paper" && <Button size="sm" variant="outline" onClick={() => onNetwork(id)}><Network className="size-4" /> Paper Network</Button>}
          {article.category === "paper" && <Button size="sm" variant="outline" disabled={busy || tracked} onClick={() => void trackPaper()}><Radar className="size-4" />{tracked ? "Tracking paper" : "Track in Radar"}</Button>}
          {article.category === "paper" && arxivPdf(article.url) && <Button size="sm" variant="outline" asChild><a href={arxivPdf(article.url)} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" /> Paper PDF</a></Button>}
          <Button size="sm" variant="outline" asChild><a href={article.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-4" /> Publisher</a></Button>
          <Button size="icon-sm" variant="ghost" aria-label={wide ? "Exit full screen" : "Full screen reader"} onClick={() => setWide(!wide)}>{wide ? <Minimize2 /> : <Maximize2 />}</Button>
        </div>
        <div className="flex gap-1 border-b pb-2">
          {([["read", "Read"], ["notes", "Notes"], ["translate", "Translate"]] as const).map(([v, label]) =>
            <Button key={v} size="sm" variant={tab === v ? "secondary" : "ghost"} onClick={() => setTab(v)}>{v === "notes" && <NotebookPen />}{v === "translate" && <Languages />}{label}</Button>)}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          {tab === "read" && <div className="mx-auto max-w-3xl space-y-3">
            {showImages && <NewsImage key={article.image_url} article={article} className="h-48 w-full sm:h-60" />}
            {article.category === "paper" && (article.authors || article.venue) && <p className="text-sm text-muted-foreground">{[article.authors, article.venue].filter(Boolean).join(" · ")}</p>}
            {!!article.manual && <p className="text-xs text-muted-foreground">Manually saved excerpt. Open LinkedIn for the original post.</p>}
            {!article.manual && !article.cached && <p className="text-xs text-muted-foreground">Showing the feed summary. Cache the article for offline reading when the publisher allows it.</p>}
            {selection && <div className="sticky top-0 z-10 space-y-2 rounded-lg border bg-popover p-3 shadow-md">
              <div className="flex flex-wrap items-center gap-2">
                {(Object.keys(colors) as Highlight["color"][]).map(c => <button key={c} aria-label={c + " highlight"} onClick={() => setColor(c)}
                  className={cn("size-6 rounded-full border border-foreground/20", colors[c], color === c && "ring-2 ring-ring ring-offset-2")} />)}
                <Button size="sm" disabled={busy} onClick={() => void addHighlight()}>Highlight</Button>
                <Button size="sm" variant="ghost" onClick={() => setTab("translate")}>Translate</Button>
                <Button size="sm" variant="ghost" onClick={() => setSelection(null)}>Cancel</Button>
              </div>
              <input className="w-full rounded-md border bg-background px-2 py-1 text-sm" placeholder="Comment on highlight (optional)" value={comment} onChange={e => setComment(e.target.value)} />
            </div>}
            {content ? <div ref={contentRef} dir="auto" onMouseUp={capture} onKeyUp={capture}
              className="select-text whitespace-pre-wrap text-[15px] leading-7">{fragments}</div> :
              <p className="text-sm text-muted-foreground">This feed has no summary. Open the publisher or cache the article.</p>}
          </div>}
          {tab === "notes" && <div className="space-y-4">
            {article.category === "paper" && <div className="space-y-2">
              <label className="grid gap-2 text-sm font-medium">Journal or venue
                <input className="rounded-lg border bg-background px-3 py-2 font-normal" value={venue} maxLength={200} onChange={e => setVenue(e.target.value)} placeholder="e.g. Nature Astronomy" /></label>
              <Button size="sm" variant="outline" disabled={busy || venue === article.venue} onClick={() => void patch({ venue })}>Save venue</Button>
            </div>}
            <label className="grid gap-2 text-sm font-medium">Personal notes
              <textarea dir="auto" className="min-h-32 rounded-lg border bg-background p-3 font-normal" value={note} maxLength={30000} onChange={e => setNote(e.target.value)} /></label>
            <Button disabled={busy || note === article.note} onClick={() => void patch({ note })}>Save notes</Button>
            <div className="grid gap-2"><h3 className="font-semibold">Highlights</h3>
              {(article.highlights || []).map((h, i) => <div key={i} className="flex items-start gap-2 rounded-lg border p-3 text-sm">
                <div className="min-w-0 flex-1"><mark className={colors[h.color]}>{characters.slice(h.start, h.end).join("")}</mark>{h.comment && <p className="mt-1 text-muted-foreground">{h.comment}</p>}</div>
                <Button size="icon-sm" variant="ghost" disabled={busy} aria-label="Remove highlight" onClick={() => void patch({ highlights: (article.highlights || []).filter((_, n) => n !== i) })}><Trash2 /></Button>
              </div>)}
            </div>
            <div className="grid gap-2"><h3 className="font-semibold">Collections</h3>
              {collections.length ? collections.map(c => <label key={c.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={article.collection_ids.includes(c.id)} disabled={busy} onChange={() => void membership(c.id)} />{c.name}</label>) :
                <p className="text-sm text-muted-foreground">Create a collection from the Collections section first.</p>}
            </div>
          </div>}
          {tab === "translate" && <NewsTranslation initialText={selection?.text || ""} fallbackText={content} />}
        </div>
      </>}
    </DialogContent>
  </Dialog>
}
