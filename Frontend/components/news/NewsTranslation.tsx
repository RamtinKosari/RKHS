"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { studioApi } from "@/lib/studio-api"

type Info = { available: boolean; error?: string; languages: { code: string; name: string }[]; pairs: { source: string; target: string }[]; indirectPairs?: { source: string; target: string; via: string[] }[] }
export default function NewsTranslation({ initialText, fallbackText }: { initialText: string; fallbackText: string }) {
  const [info, setInfo] = useState<Info | null>(null)
  const [text, setText] = useState((initialText || fallbackText).slice(0, 3000))
  const [source, setSource] = useState("")
  const [target, setTarget] = useState("")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let live = true
    studioApi<Info>("bookshelf/translate/languages").then(d => {
      if (!live) return
      setInfo(d)
      const p = d.pairs.find(x => x.source === "en" && x.target === "fa") || d.pairs[0]
      if (p) { setSource(p.source); setTarget(p.target) }
    }).catch(e => { if (live) setError(e.message) })
    return () => { live = false }
  }, [])
  const name = (code: string) => info?.languages.find(l => l.code === code)?.name || code
  const sources = [...new Set(info?.pairs.map(p => p.source) || [])]
  const targets = [...new Set(info?.pairs.filter(p => p.source === source).map(p => p.target) || [])]
  async function translate() {
    setBusy(true); setError(""); setResult("")
    try { const d = await studioApi<{ text: string }>("bookshelf/translate", "POST", { text, source, target }); setResult(d.text) }
    catch (e) { setError(e instanceof Error ? e.message : "Translation failed") }
    finally { setBusy(false) }
  }
  return <div className="space-y-3">
    <p className="text-sm text-muted-foreground">Translation uses the local Argos models installed for Bookshelf. Select text in the reader or edit the text below.</p>
    {info && !info.pairs.length && <p className="text-sm text-amber-500">{info.error || "No translation models installed. See the Bookshelf setup guide."}</p>}
    {!!sources.length && <>
      <div className="flex flex-wrap gap-3">
        <label className="grid gap-1 text-sm">From<Select value={source} onValueChange={v => { setSource(v); setTarget(info?.pairs.find(p => p.source === v)?.target || ""); setResult("") }}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{sources.map(s => <SelectItem key={s} value={s}>{name(s)}</SelectItem>)}</SelectContent></Select></label>
        <label className="grid gap-1 text-sm">To<Select value={target} onValueChange={v => { setTarget(v); setResult("") }}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{targets.map(t => <SelectItem key={t} value={t}>{name(t)}</SelectItem>)}</SelectContent></Select></label>
      </div>
      {info?.indirectPairs?.find(p => p.source === source && p.target === target)?.via?.length ? <p className="text-xs text-amber-500">This pair translates through an intermediate language.</p> : null}
      <textarea dir="auto" maxLength={3000} className="min-h-32 w-full rounded-lg border bg-background p-3 text-sm" value={text} onChange={e => { setText(e.target.value); setResult("") }} />
      <Button disabled={busy || !text.trim() || !source || !target} onClick={() => void translate()}>{busy ? "Translating…" : "Translate locally"}</Button>
      {result && <p dir="auto" className="whitespace-pre-wrap rounded-lg border p-3 text-sm">{result}</p>}
    </>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>
}
