"use client"

import { useEffect, useState } from "react"
import { Bell, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { studioApi } from "@/lib/studio-api"
import type { Notice } from "@/lib/automation"

export default function AutomationAlerts({ onOpen }: { onOpen: () => void }) {
  const [notices, setNotices] = useState<Notice[]>([])
  useEffect(() => {
    let alive = true
    const poll = () => studioApi<{ notifications: Notice[] }>("automation/notifications")
      .then(d => { if (alive) setNotices(d.notifications.filter(n => !n.read).slice(0, 3)) }).catch(() => {})
    void poll()
    const timer = window.setInterval(poll, 30000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])
  async function dismiss(id: string) {
    try {
      await studioApi(`automation/notifications/${id}/read`, "POST")
      setNotices(n => n.filter(x => x.id !== id))
    } catch { /* Retry on the next poll. */ }
  }
  if (!notices.length) return null
  return <div className="fixed bottom-4 left-4 z-50 flex max-w-sm flex-col gap-2">
    {notices.map(n => <div key={n.id} className="flex items-center gap-2 rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg">
      <Bell className="size-4 text-primary" /><button className="flex-1 text-left text-sm" onClick={() => { onOpen(); void dismiss(n.id) }}>{n.message}</button>
      <Button variant="ghost" size="icon-sm" aria-label="Mark notification read" onClick={() => void dismiss(n.id)}><X /></Button>
    </div>)}
  </div>
}
