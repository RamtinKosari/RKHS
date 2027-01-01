"use client"

import { useEffect, useState } from "react"
import { Bell, X } from "lucide-react"
import { plannerApi } from "@/lib/planner"
import { Button } from "@/components/ui/button"

type Reminder = { id: string; key: string; title: string; at: string }

export default function PlannerReminders({ onOpen }: { onOpen: () => void }) {
  const [alerts, setAlerts] = useState<Reminder[]>([])
  useEffect(() => {
    let alive = true
    let busy = false
    const poll = async () => {
      if (busy) return
      busy = true
      try {
        const { reminders } = await plannerApi<{ reminders: Reminder[] }>("/reminders")
        if (!alive) return
        let seen: Record<string, number> = {}
        try { seen = JSON.parse(localStorage.getItem("rkhs-planner-reminders") || "{}") } catch { /* storage unavailable */ }
        const now = Date.now()
        seen = Object.fromEntries(Object.entries(seen).filter(([, time]) => now - time < 86400000 * 8))
        const fresh = reminders.filter(r => !seen[`${r.id}:${r.key}:${r.at}`])
        for (const r of fresh) {
          seen[`${r.id}:${r.key}:${r.at}`] = now
          if ("Notification" in window && Notification.permission === "granted") {
            try { new Notification("RKHS Planner", { body: r.title, tag: `${r.id}:${r.key}` }) } catch { /* browser may disallow desktop notifications */ }
          }
        }
        try { localStorage.setItem("rkhs-planner-reminders", JSON.stringify(seen)) } catch { /* storage unavailable */ }
        if (fresh.length) setAlerts(previous => [...previous, ...fresh].slice(-5))
      } catch { /* Planner may be offline. Retry on the next poll. */ }
      finally { busy = false }
    }
    void poll()
    const timer = window.setInterval(poll, 30000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [])
  if (!alerts.length) return null
  return <div className="fixed bottom-4 right-4 z-50 flex max-w-sm flex-col gap-2">
    {alerts.map((a, i) => <div key={`${a.id}:${a.key}`} className="flex items-center gap-2 rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg">
      <Bell className="size-4 text-amber-500" />
      <button className="flex-1 text-left text-sm" onClick={() => { onOpen(); setAlerts(prev => prev.filter((_, n) => n !== i)) }}>{a.title}</button>
      <Button variant="ghost" size="icon-sm" aria-label="Dismiss reminder" onClick={() => setAlerts(prev => prev.filter((_, n) => n !== i))}><X /></Button>
    </div>)}
  </div>
}
