"use client"

import { useEffect } from "react"

const PREFIX = "rkhs-reading-pending-"
const IDLE_MS = 5 * 60_000
type Session = { sessionId: string; bookId: string; days: Record<string, number> }

export function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

function sessionId() {
  const bytes = new Uint8Array(16)
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
}

function save(session: Session) {
  try { localStorage.setItem(PREFIX + session.sessionId, JSON.stringify(session)) } catch { /* storage unavailable */ }
}

const sending = new Set<string>()

/** Retry cumulative totals safely after network failures or closing the reader. */
export async function flushReadingTimes() {
  let keys: string[]
  try { keys = Object.keys(localStorage).filter((k) => k.startsWith(PREFIX)) } catch { return }
  await Promise.all(keys.map(async (key) => {
    if (sending.has(key)) return
    let raw: string | null
    try { raw = localStorage.getItem(key) } catch { return }
    if (!raw) return
    sending.add(key)
    try {
      const response = await fetch("/api/bookshelf/reading-time", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: raw, keepalive: true,
      })
      if (response.ok || response.status === 404) {
        if (localStorage.getItem(key) === raw) localStorage.removeItem(key)
      }
    } catch { /* retry on the next flush */ }
    finally { sending.delete(key) }
  }))
}

/** Count foreground reader time, pausing after five minutes without activity. */
export function useReadingTimer(bookId: string, enabled: boolean) {
  useEffect(() => {
    if (!enabled) return
    const session: Session = { sessionId: sessionId(), bookId, days: {} }
    let previous = Date.now()
    let lastActivity = previous
    let active = document.visibilityState === "visible" && document.hasFocus()
    let ticks = 0

    function account() {
      const now = Date.now()
      // Ignore suspended devices and clock changes.
      if (active && now > previous && now - previous <= 15_000) {
        let start = previous
        const end = Math.min(now, lastActivity + IDLE_MS)
        while (start < end) {
          const d = new Date(start)
          const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime()
          const stop = Math.min(end, midnight)
          const day = localDay(d)
          session.days[day] = (session.days[day] ?? 0) + stop - start
          start = stop
        }
        if (Object.keys(session.days).length) save(session)
      }
      previous = now
    }
    function activity() { lastActivity = Date.now() }
    function focusChanged() {
      account()
      active = document.visibilityState === "visible" && document.hasFocus()
      if (active) lastActivity = Date.now()
      else void flushReadingTimes()
    }
    function onPageHide() { account(); void flushReadingTimes() }
    const timer = window.setInterval(() => {
      account()
      if (++ticks % 3 === 0) void flushReadingTimes()
    }, 5000)
    const events = ["pointerdown", "pointermove", "keydown", "wheel", "scroll", "touchstart"]
    events.forEach((event) => window.addEventListener(event, activity, { passive: true, capture: true }))
    window.addEventListener("focus", focusChanged)
    window.addEventListener("blur", focusChanged)
    document.addEventListener("visibilitychange", focusChanged)
    window.addEventListener("pagehide", onPageHide)
    void flushReadingTimes()
    return () => {
      clearInterval(timer)
      events.forEach((event) => window.removeEventListener(event, activity, true))
      window.removeEventListener("focus", focusChanged)
      window.removeEventListener("blur", focusChanged)
      document.removeEventListener("visibilitychange", focusChanged)
      window.removeEventListener("pagehide", onPageHide)
      account()
      void flushReadingTimes()
    }
  }, [bookId, enabled])
}
