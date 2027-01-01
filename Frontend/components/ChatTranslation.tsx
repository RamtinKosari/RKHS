"use client"

import { useEffect, useState } from "react"
import { ArrowLeftRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { researchRequest, type TranslationInfo } from "@/lib/bookshelf-research"

export default function ChatTranslation({ text }: { text: string }) {
  const [info, setInfo] = useState<TranslationInfo | null>(null)
  const [source, setSource] = useState("")
  const [target, setTarget] = useState("")
  const [input, setInput] = useState(text.slice(0, 3000))
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let cancelled = false
    researchRequest<TranslationInfo>("translate/languages").then((data) => {
      if (cancelled) return
      setInfo(data)
      const pair = data.pairs.find((p) => p.source === "en" && p.target === "fa") || data.pairs[0]
      if (pair) { setSource(pair.source); setTarget(pair.target) }
    }).catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Translation unavailable.") })
    return () => { cancelled = true }
  }, [])
  const sources = [...new Set(info?.pairs.map((p) => p.source) || [])]
  const targets = [...new Set(info?.pairs.filter((p) => p.source === source).map((p) => p.target) || [])]
  const name = (code: string) => info?.languages.find((l) => l.code === code)?.name || code
  const swap = info?.pairs.some((p) => p.source === target && p.target === source)
  const via = info?.indirectPairs?.find((p) => p.source === source && p.target === target)?.via
  async function translate() {
    setBusy(true); setError(""); setResult("")
    try { setResult((await researchRequest<{ text: string }>("translate", "POST", { text: input, source, target })).text) }
    catch (e) { setError(e instanceof Error ? e.message : "Translation failed.") } finally { setBusy(false) }
  }
  return <section className="space-y-2 rounded-lg border bg-background p-3 text-sm">
    <p className="text-xs text-muted-foreground">Uses the installed Argos models on the RKHS server.</p>
    {info && !info.pairs.length && <p className="text-xs text-amber-500">{info.error || "No translation models installed. See the Bookshelf setup guide."}</p>}
    {!!sources.length && <>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Source language" value={source} className="rounded border bg-background p-1" onChange={(e) => {
          setSource(e.target.value); setTarget(info?.pairs.find((p) => p.source === e.target.value)?.target || ""); setResult("")
        }}>{sources.map((s) => <option key={s} value={s}>{name(s)}</option>)}</select>
        <Button type="button" size="icon-xs" variant="ghost" disabled={!swap} aria-label="Swap languages" onClick={() => { setSource(target); setTarget(source); setResult("") }}><ArrowLeftRight /></Button>
        <select aria-label="Target language" value={target} className="rounded border bg-background p-1" onChange={(e) => { setTarget(e.target.value); setResult("") }}>
          {targets.map((t) => <option key={t} value={t}>{name(t)}</option>)}</select>
      </div>
      {!!via?.length && <p className="text-xs text-amber-500">Translates through {via.map(name).join(", ")}.</p>}
      <textarea dir="auto" lang={source} value={input} maxLength={3000} onChange={(e) => { setInput(e.target.value); setResult("") }}
        className="w-full rounded border bg-background p-2" rows={3} />
      <Button type="button" size="sm" disabled={busy || !input.trim() || !target} onClick={() => void translate()}>{busy ? "Translating…" : "Translate locally"}</Button>
      {result && <p dir="auto" lang={target} className="whitespace-pre-wrap rounded border p-2">{result}</p>}
    </>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </section>
}
