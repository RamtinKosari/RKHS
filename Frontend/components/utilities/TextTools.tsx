"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { ArrowLeftRight, Bold, Clipboard, Download, FileUp, Heading, Italic, List, Maximize, Maximize2, Minimize2, Printer, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"
import { researchRequest, type TranslationInfo } from "@/lib/bookshelf-research"
import { checkResponse, DOCUMENT_API, downloadText, errorMessage } from "@/lib/utilities-documents"
import DiffViewer from "./DiffViewer"

const DRAFT_KEY = "rkhs-utilities-markdown-draft"
const FORMATS = ["txt", "md", "html"] as const
type Format = typeof FORMATS[number]

function TextArea({ value, onChange, placeholder, rows = 12 }: {
  value: string; onChange: (value: string) => void; placeholder?: string; rows?: number
}) {
  return <textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={rows}
    className="w-full resize-y rounded-lg border bg-transparent p-3 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-zinc-400" />
}

function CopyButton({ text }: { text: string }) {
  const [message, setMessage] = useState("")
  return <div className="flex items-center gap-2">
    <Button size="sm" variant="outline" disabled={!text} onClick={async () => {
      try { await navigator.clipboard.writeText(text); setMessage("Copied") }
      catch { setMessage("Clipboard unavailable") }
    }}><Clipboard /> Copy</Button>
    {message && <span role="status" className="text-xs text-zinc-500">{message}</span>}
  </div>
}

async function convertText(text: string, from: Format, to: Format) {
  const response = await checkResponse(await fetch(`${DOCUMENT_API}/convert`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, from, to }),
  }))
  return (await response.json()).text as string
}

function MarkdownPreview({ text }: { text: string }) {
  return <div className="prose prose-sm dark:prose-invert max-w-none [&_h1]:text-2xl [&_h2]:text-xl [&_h3]:text-lg [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-2 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-zinc-100 [&_pre]:p-3 dark:[&_pre]:bg-zinc-900 [&_a]:text-sky-500 [&_table]:border-collapse [&_td]:border [&_td]:p-1 [&_th]:border [&_th]:p-1">
    {text ? <ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown> : <p className="text-zinc-500">Preview appears here.</p>}
  </div>
}

export function MarkdownTool() {
  const [text, setText] = useState(() => {
    try { return typeof window === "undefined" ? "" : localStorage.getItem(DRAFT_KEY) ?? "" } catch { return "" }
  })
  const [name, setName] = useState("document")
  const [mode, setMode] = useState<"split" | "edit" | "preview">("split")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const editor = useRef<HTMLTextAreaElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const preview = useRef<HTMLElement>(null)
  const expandedPreview = useRef<HTMLElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [fullscreen, setFullscreen] = useState<"inline" | "expanded" | null>(null)
  useEffect(() => {
    const changed = () => {
      const element = document.fullscreenElement
      setFullscreen(element && element === preview.current ? "inline" : element && element === expandedPreview.current ? "expanded" : null)
    }
    document.addEventListener("fullscreenchange", changed)
    return () => {
      document.removeEventListener("fullscreenchange", changed)
      if (document.fullscreenElement && (document.fullscreenElement === preview.current || document.fullscreenElement === expandedPreview.current)) {
        void document.exitFullscreen().catch(() => {})
      }
    }
  }, [])
  async function toggleFullscreen(element: HTMLElement | null) {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else if (element?.requestFullscreen) await element.requestFullscreen()
      else setError("Browser fullscreen is unavailable on this device. Use the larger preview instead.")
    } catch { setError("Browser fullscreen is unavailable on this device. Use the larger preview instead.") }
  }
  function closeExpanded() {
    if (document.fullscreenElement && document.fullscreenElement === expandedPreview.current) void document.exitFullscreen().catch(() => {})
    setExpanded(false)
  }
  function update(value: string) {
    setText(value)
    try { localStorage.setItem(DRAFT_KEY, value) } catch { setError("Draft storage is unavailable. Download a copy to keep it.") }
  }
  function insert(before: string, after = "", example = "text") {
    const field = editor.current
    if (!field) return
    const start = field.selectionStart, end = field.selectionEnd
    const selection = text.slice(start, end) || example
    update(text.slice(0, start) + before + selection + after + text.slice(end))
    requestAnimationFrame(() => { field.focus(); field.setSelectionRange(start + before.length, start + before.length + selection.length) })
  }
  const filename = name.trim().replace(/[^\p{L}\p{N} _.-]/gu, "_").replace(/\.(md|html|txt)$/i, "") || "document"
  return <div className="space-y-4">
    <style>{`@media print {
      body * { visibility: hidden !important; }
      .rkhs-print-document, .rkhs-print-document * { visibility: visible !important; }
      .rkhs-print-document { position: absolute !important; left: 0; top: 0; width: 100%; color: black !important; background: white !important; border: 0 !important; }
    }`}</style>
    <div className="flex flex-wrap items-center gap-2">
      <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Document name" className="w-44" />
      <input ref={input} type="file" accept=".md,.markdown,.txt" className="hidden" onChange={async (e) => {
        const file = e.target.files?.[0]; e.target.value = ""
        if (!file) return
        if (file.size > 1_000_000) { setError("Choose a text file under 1 MB."); return }
        if (text && !window.confirm("Replace the current draft with this file?")) return
        try { update(await file.text()); setName(file.name.replace(/\.[^.]+$/, "")); setError("") }
        catch (err) { setError(errorMessage(err)) }
      }} />
      <Button variant="outline" size="sm" onClick={() => input.current?.click()}><FileUp /> Import</Button>
      <Button variant="outline" size="sm" onClick={() => downloadText(text, `${filename}.md`, "text/markdown")}><Download /> Markdown</Button>
      <Button variant="outline" size="sm" disabled={busy || !text} onClick={async () => {
        setBusy(true); setError("")
        try { downloadText(await convertText(text, "md", "html"), `${filename}.html`, "text/html") }
        catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
      }}><Download /> HTML</Button>
      <Button variant="outline" size="sm" onClick={() => { setMode("preview"); requestAnimationFrame(() => requestAnimationFrame(() => window.print())) }}><Printer /> Print / PDF</Button>
    </div>
    <div className="flex flex-wrap justify-between gap-2">
      <div className="flex gap-1">{(["edit", "split", "preview"] as const).map((m) =>
        <Button key={m} size="sm" variant={mode === m ? "secondary" : "ghost"} onClick={() => setMode(m)} className="capitalize">{m}</Button>)}</div>
      <span className="self-center text-xs text-zinc-500">Draft saved in this browser</span>
    </div>
    <div className={cn("grid gap-3", mode === "split" && "lg:grid-cols-2")}>
      {mode !== "preview" && <div className="rounded-xl border overflow-hidden">
        <div className="flex items-center gap-1 border-b p-2">
          <Button size="icon-sm" variant="ghost" aria-label="Bold" onClick={() => insert("**", "**")}><Bold /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Italic" onClick={() => insert("_", "_")}><Italic /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Heading" onClick={() => insert("## ")}><Heading /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="List item" onClick={() => insert("- ")}><List /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Code" onClick={() => insert("`", "`")}><span className="font-mono">{"</>"}</span></Button>
        </div>
        <textarea ref={editor} value={text} onChange={(e) => update(e.target.value)} placeholder="# Start writing…"
          className="min-h-80 w-full resize-y bg-transparent p-4 font-mono text-sm outline-none" />
      </div>}
      {mode !== "edit" && <section ref={preview} className="rkhs-markdown-pane rounded-xl border overflow-hidden">
        <div className="flex items-center justify-between border-b px-3 py-1">
          <span className="text-xs text-zinc-500">Preview</span>
          <div className="flex gap-1">
            {!fullscreen && <Button size="icon-sm" variant="ghost" aria-label="Open larger preview" title="Open larger preview" onClick={() => setExpanded(true)}><Maximize /></Button>}
            <Button size="icon-sm" variant="ghost" aria-label={fullscreen === "inline" ? "Exit fullscreen" : "Enter fullscreen"} title="Toggle fullscreen" onClick={() => void toggleFullscreen(preview.current)}>
              {fullscreen === "inline" ? <Minimize2 /> : <Maximize2 />}
            </Button>
          </div>
        </div>
        <div className="rkhs-markdown-body rkhs-print-document min-h-80 p-5 break-words"><MarkdownPreview text={text} /></div>
      </section>}
    </div>
    <style>{`
      .rkhs-markdown-pane:fullscreen { display: flex; flex-direction: column; border-radius: 0; background: var(--background); color: var(--foreground); }
      .rkhs-markdown-pane:fullscreen .rkhs-markdown-body { flex: 1; min-height: 0; overflow: auto; }
    `}</style>
    <Dialog open={expanded} onOpenChange={(open) => { if (!open) closeExpanded() }}>
      <DialogContent showCloseButton={false} className="max-w-[95vw] sm:max-w-[95vw] p-0 gap-0 overflow-hidden"
        onEscapeKeyDown={(event) => { if (document.fullscreenElement === expandedPreview.current) event.preventDefault() }}>
        <section ref={expandedPreview} className="rkhs-markdown-pane flex max-h-[90dvh] flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
            <div><DialogTitle>Markdown preview</DialogTitle><DialogDescription className="sr-only">Expanded document preview</DialogDescription></div>
            <div className="flex gap-1">
              <Button size="icon-sm" variant="ghost" aria-label={fullscreen === "expanded" ? "Exit fullscreen" : "Enter fullscreen"} title="Toggle fullscreen" onClick={() => void toggleFullscreen(expandedPreview.current)}>
                {fullscreen === "expanded" ? <Minimize2 /> : <Maximize2 />}
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label="Close preview" onClick={closeExpanded}><X /></Button>
            </div>
          </div>
          <div className="rkhs-markdown-body overflow-auto p-5 sm:p-8 break-words"><MarkdownPreview text={text} /></div>
        </section>
      </DialogContent>
    </Dialog>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
  </div>
}

const TRANSFORMS: { name: string; run: (s: string) => string }[] = [
  { name: "UPPERCASE", run: (s) => s.toUpperCase() },
  { name: "lowercase", run: (s) => s.toLowerCase() },
  { name: "Title case", run: (s) => s.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase()) },
  { name: "Trim lines", run: (s) => s.split("\n").map((l) => l.trim()).join("\n") },
  { name: "Remove empty lines", run: (s) => s.split("\n").filter((l) => l.trim()).join("\n") },
  { name: "Remove duplicate lines", run: (s) => [...new Set(s.split("\n"))].join("\n") },
  { name: "Sort lines A–Z", run: (s) => s.split("\n").sort((a, b) => a.localeCompare(b)).join("\n") },
  { name: "Normalize spaces", run: (s) => s.replace(/[^\S\n]+/g, " ").trim() },
]

export function TextTool() {
  const [text, setText] = useState("")
  const [previous, setPrevious] = useState<string | null>(null)
  const [tab, setTab] = useState<"edit" | "compare">("edit")
  const stats = useMemo(() => ({ characters: Array.from(text).length, words: text.trim() ? text.trim().split(/\s+/).length : 0,
    lines: text ? text.split("\n").length : 0 }), [text])
  return <div className="space-y-4">
    <div className="flex gap-2">
      <Button size="sm" variant={tab === "edit" ? "secondary" : "outline"} onClick={() => setTab("edit")}>Text toolkit</Button>
      <Button size="sm" variant={tab === "compare" ? "secondary" : "outline"} onClick={() => setTab("compare")}>Compare texts</Button>
    </div>
    {tab === "compare" ? <DiffViewer /> : <>
    <div className="grid grid-cols-3 gap-2">{Object.entries(stats).map(([k, v]) => <div key={k} className="rounded-lg border p-3">
      <span className="text-xs text-zinc-500 capitalize">{k}</span><p className="text-xl font-semibold tabular-nums">{v.toLocaleString()}</p>
    </div>)}</div>
    <TextArea value={text} onChange={(v) => { setText(v); setPrevious(null) }} placeholder="Paste or type text…" />
    <div className="flex flex-wrap gap-2">{TRANSFORMS.map((t) => <Button key={t.name} size="sm" variant="outline"
      disabled={!text} onClick={() => { setPrevious(text); setText(t.run(text)) }}>{t.name}</Button>)}</div>
    <div className="flex gap-2"><CopyButton text={text} /><Button size="sm" variant="ghost" disabled={previous === null}
      onClick={() => { if (previous !== null) { setText(previous); setPrevious(null) } }}>Undo transform</Button>
      <Button size="sm" variant="ghost" onClick={() => { setPrevious(text); setText("") }}>Clear</Button></div>
    </>}
  </div>
}

export function ConverterTool() {
  const [text, setText] = useState("")
  const [from, setFrom] = useState<Format>("md")
  const [to, setTo] = useState<Format>("html")
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <label className="text-sm">From<select className="block rounded-md border bg-background p-2" value={from}
        onChange={(e) => { setFrom(e.target.value as Format); setResult(null) }}>{FORMATS.map((f) => <option key={f}>{f}</option>)}</select></label>
      <Button size="icon" variant="ghost" aria-label="Swap formats" onClick={() => { setFrom(to); setTo(from); if (result !== null) setText(result); setResult(null) }}><ArrowLeftRight /></Button>
      <label className="text-sm">To<select className="block rounded-md border bg-background p-2" value={to}
        onChange={(e) => { setTo(e.target.value as Format); setResult(null) }}>{FORMATS.map((f) => <option key={f}>{f}</option>)}</select></label>
      <label className="text-sm cursor-pointer rounded-md border px-3 py-2"><FileUp className="inline size-4" /> Import text
        <input type="file" accept=".txt,.md,.markdown,.html,.htm" className="hidden" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = ""; if (!f) return
          if (f.size > 1_000_000) { setError("Choose a file under 1 MB."); return }
          try { setText(await f.text()); setFrom(/\.html?$/i.test(f.name) ? "html" : /\.(md|markdown)$/i.test(f.name) ? "md" : "txt"); setResult(null); setError("") }
          catch (err) { setError(errorMessage(err)) }
        }} /></label>
    </div>
    <TextArea value={text} onChange={(v) => { setText(v); setResult(null) }} placeholder="Paste document text…" />
    <Button disabled={!text || busy} onClick={async () => {
      setBusy(true); setError("")
      try { setResult(await convertText(text, from, to)) } catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
    }}>{busy ? "Converting…" : "Convert"}</Button>
    {result !== null && <div className="space-y-2"><h2 className="font-semibold">Result</h2>
      <TextArea value={result} onChange={setResult} rows={8} />
      <div className="flex gap-2"><CopyButton text={result} /><Button size="sm" variant="outline"
        onClick={() => downloadText(result, `converted.${to}`, to === "html" ? "text/html" : "text/plain")}><Download /> Download</Button></div>
    </div>}
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
  </div>
}

export function TranslatorTool() {
  const [info, setInfo] = useState<TranslationInfo | null>(null)
  const [source, setSource] = useState(""), [target, setTarget] = useState("")
  const [text, setText] = useState(""), [result, setResult] = useState("")
  const [error, setError] = useState(""), [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  async function load() {
    setLoading(true); setError("")
    try {
      const data = await researchRequest<TranslationInfo>("translate/languages")
      setInfo(data)
      const pair = data.pairs.find((p) => p.source === "en" && p.target === "fa") ?? data.pairs[0]
      if (pair) { setSource(pair.source); setTarget(pair.target) }
    } catch (err) { setError(errorMessage(err)) } finally { setLoading(false) }
  }
  const sources = [...new Set(info?.pairs.map((p) => p.source) ?? [])]
  const targets = [...new Set(info?.pairs.filter((p) => p.source === source).map((p) => p.target) ?? [])]
  const label = (code: string) => info?.languages.find((l) => l.code === code)?.name ?? code
  const via = info?.indirectPairs?.find((p) => p.source === source && p.target === target)?.via
  return <div className="space-y-4">
    {!info && <Button variant="outline" disabled={loading} onClick={() => void load()}>{loading ? "Loading…" : "Load installed languages"}</Button>}
    {info && !info.pairs.length && <p className="text-sm text-amber-500">{info.error || "No Argos language models are installed. See the Bookshelf setup guide."}</p>}
    {!!sources.length && <>
      <div className="flex flex-wrap items-end gap-2">
        <label className="text-sm">From<select disabled={busy} className="block rounded-md border bg-background p-2" value={source} onChange={(e) => {
          setSource(e.target.value); setTarget(info?.pairs.find((p) => p.source === e.target.value)?.target ?? ""); setResult("")
        }}>{sources.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
        <Button size="icon" variant="ghost" aria-label="Swap languages" disabled={busy || !info?.pairs.some((p) => p.source === target && p.target === source)}
          onClick={() => { setSource(target); setTarget(source); setResult("") }}><ArrowLeftRight /></Button>
        <label className="text-sm">To<select disabled={busy} className="block rounded-md border bg-background p-2" value={target}
          onChange={(e) => { setTarget(e.target.value); setResult("") }}>{targets.map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></label>
      </div>
      {via?.length ? <p className="text-xs text-amber-500">Translates through {via.map(label).join(", ")}.</p> : null}
      <textarea dir="auto" lang={source} rows={7} maxLength={3000} value={text} disabled={busy} onChange={(e) => { setText(e.target.value); setResult("") }}
        className="w-full rounded-lg border bg-transparent p-3 text-sm" placeholder="Enter text to translate…" />
      <Button disabled={!text.trim() || busy} onClick={async () => {
        setBusy(true); setError(""); setResult("")
        try { setResult((await researchRequest<{ text: string }>("translate", "POST", { text, source, target })).text) }
        catch (err) { setError(errorMessage(err)) } finally { setBusy(false) }
      }}>{busy ? "Translating…" : "Translate locally"}</Button>
      {result && <div className="space-y-2"><p dir="auto" lang={target} className="rounded-lg border p-3 whitespace-pre-wrap">{result}</p><CopyButton text={result} /></div>}
    </>}
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
  </div>
}
