"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Maximize2, Minimize2, Moon, Save, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

const blank = '<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>'
const themeKey = "rkhs.drawio.theme"
type Theme = "light" | "dark"

function savedTheme(): Theme {
  try { return localStorage.getItem(themeKey) === "light" ? "light" : "dark" }
  catch { return "dark" }
}

export default function DrawioEditor({ url, xml, onChange, onSave, canSave, saveStatus, saveError }: {
  url: string; xml: string; onChange: (xml: string) => void; onSave: (xml: string) => void; canSave: boolean
  saveStatus: string; saveError: string
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const initial = useRef(xml)
  const [initialTheme] = useState<Theme>(savedTheme)
  const [theme, setTheme] = useState<Theme>(initialTheme)
  const currentTheme = useRef(theme)
  const ready = useRef(false)
  const [isReady, setIsReady] = useState(false)
  const [requestingSave, setRequestingSave] = useState(false)
  const [exportError, setExportError] = useState("")
  const saveTimeout = useRef<number | null>(null)
  const [fullscreen, setFullscreen] = useState(false)
  const [fallback, setFallback] = useState(false)
  const src = useMemo(() => {
    const target = new URL(url, window.location.origin)
    target.searchParams.set("embed", "1")
    target.searchParams.set("proto", "json")
    target.searchParams.set("offline", "1")
    target.searchParams.set("stealth", "1")
    target.searchParams.set("plugins", "0")
    target.searchParams.set("spin", "1")
    target.searchParams.set("dark", initialTheme === "dark" ? "1" : "0")
    return target
  }, [url, initialTheme])
  const send = useCallback((message: object) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify(message), src.origin)
  }, [src])
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== src.origin || event.source !== frame.current?.contentWindow || typeof event.data !== "string") return
      let message: { event?: string; xml?: string; format?: string }
      try { message = JSON.parse(event.data) } catch { return }
      if (!message || typeof message !== "object") return
      if (message.event === "init") {
        ready.current = true
        setIsReady(true)
        send({ action: "load", xml: initial.current || blank, autosave: 1 })
        send({ action: "invokeAction", actionName: currentTheme.current === "dark" ? "darkMode" : "lightMode" })
      }
      if (typeof message.xml === "string" && message.xml.length <= 5000000) {
        if (message.event === "autosave") onChange(message.xml)
        if (message.event === "save") onSave(message.xml)
        if (message.event === "export" && message.format === "xml" && saveTimeout.current !== null) {
          window.clearTimeout(saveTimeout.current)
          saveTimeout.current = null
          setRequestingSave(false)
          onSave(message.xml)
        }
      }
    }
    window.addEventListener("message", receive)
    return () => window.removeEventListener("message", receive)
  }, [src, send, onChange, onSave])
  useEffect(() => () => {
    if (saveTimeout.current !== null) window.clearTimeout(saveTimeout.current)
  }, [])
  useEffect(() => {
    currentTheme.current = theme
    try { localStorage.setItem(themeKey, theme) } catch { /* Storage may be disabled. */ }
    if (ready.current) send({ action: "invokeAction", actionName: theme === "dark" ? "darkMode" : "lightMode" })
  }, [theme, send])
  useEffect(() => {
    function syncFullscreen() {
      const active = !!document.fullscreenElement && !!container.current?.contains(document.fullscreenElement)
      setFullscreen(active)
      if (ready.current) send({ action: "fullscreenChanged", value: active })
    }
    document.addEventListener("fullscreenchange", syncFullscreen)
    return () => document.removeEventListener("fullscreenchange", syncFullscreen)
  }, [send])
  useEffect(() => {
    if (!fallback) return
    const previous = document.body.style.overflow
    document.body.style.overflow = "hidden"
    function escape(e: KeyboardEvent) { if (e.key === "Escape") setFallback(false) }
    window.addEventListener("keydown", escape)
    return () => { document.body.style.overflow = previous; window.removeEventListener("keydown", escape) }
  }, [fallback])
  useEffect(() => {
    if (fallback && ready.current) send({ action: "fullscreenChanged", value: true })
    return () => { if (fallback && ready.current) send({ action: "fullscreenChanged", value: false }) }
  }, [fallback, send])
  async function toggleFullscreen() {
    if (fallback) { setFallback(false); return }
    if (document.fullscreenElement && container.current?.contains(document.fullscreenElement)) {
      try { await document.exitFullscreen() } catch { /* Browser may already have exited. */ }
      return
    }
    try {
      if (!container.current?.requestFullscreen) throw new Error("Fullscreen unavailable")
      await container.current.requestFullscreen()
    } catch { setFallback(true) }
  }
  function saveDiagram() {
    if (!ready.current || saveTimeout.current !== null) return
    setExportError("")
    setRequestingSave(true)
    saveTimeout.current = window.setTimeout(() => {
      saveTimeout.current = null
      setRequestingSave(false)
      setExportError("Could not read the diagram. Try saving again.")
    }, 5000)
    send({ action: "export", format: "xml" })
  }
  const expanded = fullscreen || fallback
  return <div ref={container} className={cn("flex min-w-0 flex-col overflow-hidden rounded-xl border bg-background",
    expanded && "fixed inset-0 z-[100] h-dvh w-screen rounded-none p-2", "fullscreen:rounded-none fullscreen:p-2")}>
    <div className="flex flex-wrap items-center justify-between gap-2 border-b px-2 py-1.5">
      <span className="px-1 text-xs font-medium text-muted-foreground">draw.io editor</span>
      <div className="flex items-center gap-1">
        {expanded && <span role="status" className="text-xs text-muted-foreground">{saveStatus}</span>}
        {expanded && <Button type="button" variant="outline" size="sm" disabled={!isReady || !canSave || requestingSave}
          onClick={saveDiagram}><Save /> Save diagram</Button>}
        <Button type="button" variant="ghost" size="sm" aria-pressed={theme === "dark"}
          onClick={() => setTheme(t => t === "dark" ? "light" : "dark")}>
          {theme === "dark" ? <Moon /> : <Sun />} {theme === "dark" ? "Dark" : "Light"}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => void toggleFullscreen()}>
          {expanded ? <Minimize2 /> : <Maximize2 />} {expanded ? "Exit fullscreen" : "Fullscreen"}
        </Button>
      </div>
    </div>
    {expanded && (saveError || exportError) && <p role="alert" className="px-2 py-1 text-sm text-destructive">{saveError || exportError}</p>}
    <iframe ref={frame} src={src.toString()} title="Self-hosted draw.io diagram editor" allow="fullscreen" allowFullScreen
      className={cn("block w-full bg-white", expanded ? "min-h-0 flex-1" : "h-[65vh] min-h-96")} />
  </div>
}
