"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Bell, Check, CheckCheck, ExternalLink, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { studioApi } from "@/lib/studio-api"
import type { Notice } from "@/lib/automation"
import { primeNotificationAudio, playNotificationSound } from "@/lib/notification-sound"

type Page = { notifications: Notice[]; total: number; unread: number }
type Target = "planner" | "automation"
function source(n: Notice) { return n.source || (n.topic ? "News" : "Automation") }
function timestamp(n: Notice) { return new Date(n.created * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) }

export default function NotificationCenter({ onOpenTarget }: { onOpenTarget: (target: Target) => void }) {
  const [unread, setUnread] = useState(0)
  const [toasts, setToasts] = useState<Notice[]>([])
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<"unread" | "all">("unread")
  const [items, setItems] = useState<Notice[]>([])
  const [total, setTotal] = useState(0)
  const [selected, setSelected] = useState("")
  const [revision, setRevision] = useState(0)
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const timers = useRef<Map<string, number>>(new Map())
  const lastUnread = useRef<number | null>(null)
  const closeToast = useCallback((id: string) => {
    const timer = timers.current.get(id)
    if (timer !== undefined) window.clearTimeout(timer)
    timers.current.delete(id)
    setToasts(old => old.filter(n => n.id !== id))
  }, [])
  useEffect(() => {
    let alive = true, initialized = false, busy = false
    const seen = new Set<string>()
    const activeTimers = timers.current
    const unlock = () => { primeNotificationAudio() }
    window.addEventListener("pointerdown", unlock, { once: true })
    window.addEventListener("keydown", unlock, { once: true })
    async function poll() {
      if (busy) return
      busy = true
      try {
        const d = await studioApi<Page>("automation/notifications?limit=100")
        if (!alive) return
        setUnread(d.unread)
        if (lastUnread.current !== null && lastUnread.current !== d.unread) setRevision(n => n + 1)
        lastUnread.current = d.unread
        const fresh = d.notifications.filter(n => !n.read && !seen.has(n.id))
        d.notifications.forEach(n => seen.add(n.id))
        if (initialized) {
          const recent = fresh.filter(n => Date.now() - n.created * 1000 < 120000).slice(0, 3).reverse()
          if (recent.length) {
            recent.forEach((n, i) => {
              playNotificationSound(n.sound || "chime", i * 0.5)
              const timer = window.setTimeout(() => closeToast(n.id), 10000 + i * 500)
              activeTimers.set(n.id, timer)
              if (n.target === "planner" && "Notification" in window && Notification.permission === "granted") {
                try { new Notification("RKHS Planner", { body: n.message, tag: n.id }) } catch { /* Browser may disallow desktop notifications. */ }
              }
            })
            setToasts(old => [...old, ...recent].slice(-3))
          }
        }
        initialized = true
      } catch { /* Retry on the next poll. */ }
      finally { busy = false }
    }
    void poll()
    const timer = window.setInterval(poll, 15000)
    const refresh = () => { void poll() }
    window.addEventListener("rkhs-notifications-changed", refresh)
    return () => {
      alive = false; window.clearInterval(timer)
      activeTimers.forEach(t => window.clearTimeout(t)); activeTimers.clear()
      window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock)
      window.removeEventListener("rkhs-notifications-changed", refresh)
    }
  }, [closeToast])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      setLoading(true); setError("")
      studioApi<Page>("automation/notifications?" + new URLSearchParams({ view, limit: "50" }), "GET", undefined, controller.signal)
        .then(d => { setItems(d.notifications); setTotal(d.total); setUnread(d.unread) })
        .catch(e => { if (!controller.signal.aborted) setError(e.message) })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }, 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [open, view, revision])

  function showNotice(id: string) {
    closeToast(id); setSelected(id); setView("all"); setOpen(true)
  }
  async function changeRead(id: string, read: boolean) {
    setError("")
    try {
      await studioApi("automation/notifications/" + encodeURIComponent(id) + (read ? "/read" : "/unread"), "POST")
      closeToast(id); setRevision(n => n + 1)
      window.dispatchEvent(new Event("rkhs-notifications-changed"))
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update notification") }
  }
  async function readAll() {
    setError("")
    try {
      await studioApi("automation/notifications/read-all", "POST")
      setToasts([]); timers.current.forEach(t => window.clearTimeout(t)); timers.current.clear()
      setUnread(0); setRevision(n => n + 1)
      window.dispatchEvent(new Event("rkhs-notifications-changed"))
    } catch (e) { setError(e instanceof Error ? e.message : "Could not mark notifications read") }
  }
  async function more() {
    setLoadingMore(true); setError("")
    try {
      const d = await studioApi<Page>("automation/notifications?" + new URLSearchParams({ view, limit: "50", offset: String(items.length) }))
      setItems(old => [...old, ...d.notifications]); setTotal(d.total); setUnread(d.unread)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load notifications") }
    finally { setLoadingMore(false) }
  }
  return <>
    <Dialog open={open} onOpenChange={v => { setOpen(v); if (!v) setSelected("") }}>
      <DialogTrigger asChild><Button variant="ghost" size="icon" className="relative shrink-0" aria-label={`Notifications, ${unread} unread`}>
        <Bell className="size-5" />{unread > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-destructive px-1 text-[10px] font-semibold leading-4 text-white">{unread > 99 ? "99+" : unread}</span>}
      </Button></DialogTrigger>
      <DialogContent className="!left-auto !right-0 !top-0 !h-dvh !max-h-none !w-full !max-w-md !translate-x-0 !translate-y-0 !rounded-none flex flex-col gap-4 overflow-hidden">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Bell className="size-5" /> Notifications</DialogTitle>
          <DialogDescription>Review missed notifications and your complete history.</DialogDescription></DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant={view === "unread" ? "secondary" : "ghost"} onClick={() => { setView("unread"); setSelected("") }}>Unread ({unread})</Button>
          <Button size="sm" variant={view === "all" ? "secondary" : "ghost"} onClick={() => { setView("all"); setSelected("") }}>All</Button>
          <Button size="sm" variant="outline" className="ml-auto" disabled={!unread} onClick={() => void readAll()}><CheckCheck className="size-4" /> Mark all read</Button>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
          {loading && <p className="text-sm text-muted-foreground">Loading notifications…</p>}
          {!loading && !items.length && <p className="rounded-lg border border-dashed p-5 text-sm text-muted-foreground">{view === "unread" ? "No unread notifications." : "No notifications yet."}</p>}
          {items.map(n => <article key={n.id} className={"space-y-2 rounded-xl border p-3 " + (selected === n.id ? "border-primary bg-secondary/60" : !n.read ? "bg-secondary/30" : "")}>
            <div className="flex items-center gap-2 text-xs text-muted-foreground"><span className="font-medium">{source(n)}</span><span>·</span><time>{timestamp(n)}</time>
              {!n.read && <span className="ml-auto size-2 rounded-full bg-sky-500" aria-label="Unread" />}</div>
            <p className="whitespace-pre-line text-sm">{n.message}</p>
            <div className="flex flex-wrap gap-1">
              <Button size="sm" variant="ghost" onClick={() => void changeRead(n.id, !n.read)}><Check className="size-3" />{n.read ? "Mark unread" : "Mark read"}</Button>
              {n.url && <Button size="sm" variant="ghost" asChild><a href={n.url} target="_blank" rel="noopener noreferrer"><ExternalLink className="size-3" /> Open link</a></Button>}
              {n.target === "planner" && <Button size="sm" variant="ghost" onClick={() => { setOpen(false); onOpenTarget("planner") }}>Open Planner</Button>}
              {(!n.target || n.target === "automation") && <Button size="sm" variant="ghost" onClick={() => { setOpen(false); onOpenTarget("automation") }}>Open Automation</Button>}
            </div>
          </article>)}
          {items.length < total && <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => void more()}>Load older</Button>}
        </div>
      </DialogContent>
    </Dialog>
    {typeof document !== "undefined" && createPortal(
      <div className="pointer-events-none fixed right-3 top-14 z-[70] flex w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-2" aria-live="polite">
        {toasts.map(n => <div key={n.id} className="pointer-events-auto flex items-start gap-2 rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg">
          <Bell className="mt-1 size-4 shrink-0 text-primary" />
          <button className="min-w-0 flex-1 text-left" onClick={() => showNotice(n.id)}>
            <span className="block text-xs font-semibold text-muted-foreground">{source(n)} · New notification</span>
            <span className="mt-1 line-clamp-4 block whitespace-pre-line text-sm">{n.message}</span>
          </button>
          <Button variant="ghost" size="icon-sm" aria-label="Dismiss popup" onClick={() => closeToast(n.id)}><X className="size-4" /></Button>
        </div>)}
      </div>, document.body)}
  </>
}
