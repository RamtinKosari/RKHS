"use client"

import { useEffect, useMemo, useRef } from "react"

const blank = '<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>'

export default function DrawioEditor({ url, xml, onChange, onSave }: {
  url: string; xml: string; onChange: (xml: string) => void; onSave: (xml: string) => void
}) {
  const frame = useRef<HTMLIFrameElement>(null)
  const initial = useRef(xml)
  const src = useMemo(() => {
    const target = new URL(url, window.location.origin)
    target.searchParams.set("embed", "1")
    target.searchParams.set("proto", "json")
    target.searchParams.set("offline", "1")
    target.searchParams.set("stealth", "1")
    target.searchParams.set("plugins", "0")
    target.searchParams.set("spin", "1")
    return target
  }, [url])
  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== src.origin || event.source !== frame.current?.contentWindow || typeof event.data !== "string") return
      let message: { event?: string; xml?: string }
      try { message = JSON.parse(event.data) } catch { return }
      if (!message || typeof message !== "object") return
      if (message.event === "init") {
        frame.current?.contentWindow?.postMessage(JSON.stringify({ action: "load", xml: initial.current || blank, autosave: 1 }), src.origin)
      }
      if (typeof message.xml === "string" && message.xml.length <= 5000000) {
        if (message.event === "autosave") onChange(message.xml)
        if (message.event === "save") onSave(message.xml)
      }
    }
    window.addEventListener("message", receive)
    return () => window.removeEventListener("message", receive)
  }, [src, onChange, onSave])
  return <iframe ref={frame} src={src.toString()} title="Self-hosted draw.io diagram editor"
    className="h-[65vh] min-h-96 w-full rounded-lg border bg-white" />
}
