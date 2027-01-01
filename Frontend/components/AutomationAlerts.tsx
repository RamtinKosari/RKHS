"use client"

import { useEffect, useState } from "react"
import { Bell, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { studioApi } from "@/lib/studio-api"
import { primeNotificationAudio, playNotificationSound } from "@/lib/notification-sound"
import { automationInboxEvent, type Notice } from "@/lib/automation"

export default function AutomationAlerts({ onOpen }: { onOpen: () => void }) {
  const [notices, setNotices] = useState<Notice[]>([])
  useEffect(() => {
    let alive = true
    let initialized = false
    const seen = new Set<string>()
    const unlock = () => { primeNotificationAudio() }
    window.addEventListener("pointerdown", unlock, { once: true })
    window.addEventListener("keydown", unlock, { once: true })
    const poll = () => studioApi<{ notifications: Notice[] }>("automation/notifications")
      .then(d => {
        if (!alive) return
        const fresh = d.notifications.filter(n => !n.read && !seen.has(n.id))
        if (initialized) fresh.slice(0, 3).forEach((n, i) => playNotificationSound(n.sound || "chime", i * 0.5))
        d.notifications.forEach(n => seen.add(n.id))
        initialized = true
        setNotices(d.notifications.filter(n => !n.read).slice(0, 3))
      }).catch(() => {})
    void poll()
    const timer = window.setInterval(poll, 30000)
    return () => {
      alive = false; window.clearInterval(timer)
      window.removeEventListener("pointerdown", unlock); window.removeEventListener("keydown", unlock)
    }
  }, [])
  async function dismiss(id: string) {
    try {
      await studioApi(`automation/notifications/${id}/read`, "POST")
      setNotices(n => n.filter(x => x.id !== id))
    } catch { /* Retry on the next poll. */ }
  }
  function openInbox(id: string) {
    try { window.sessionStorage.setItem(automationInboxEvent, "1") } catch { /* Storage may be disabled. */ }
    window.dispatchEvent(new Event(automationInboxEvent))
    onOpen(); void dismiss(id)
  }
  if (!notices.length) return null
  return <div className="fixed bottom-4 left-4 z-50 flex max-w-sm flex-col gap-2" aria-live="polite">
    {notices.map(n => <div key={n.id} className="flex items-start gap-2 rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg">
      <Bell className="mt-1 size-4 shrink-0 text-primary" />
      <button className="flex-1 whitespace-pre-line text-left text-sm" onClick={() => openInbox(n.id)}>{n.message}</button>
      <Button variant="ghost" size="icon-sm" aria-label="Mark notification read" onClick={() => void dismiss(n.id)}><X /></Button>
    </div>)}
  </div>
}
