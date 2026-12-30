"use client"

import { useEffect, useState } from "react"
import { Clipboard, Download, FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import DocumentFileInput from "./DocumentFileInput"
import { downloadBlob, downloadText, errorMessage, uploadDocuments, type DocumentCapabilities } from "@/lib/utilities-documents"

const OPERATIONS = [
  ["merge", "Merge"], ["split", "Split"], ["extract", "Extract pages"], ["reorder", "Reorder"],
  ["rotate", "Rotate"], ["text", "Extract text"],
] as const
type Operation = typeof OPERATIONS[number][0]

function TextResult({ text, title, filename, truncated = false }: { text: string; title: string; filename: string; truncated?: boolean }) {
  const [message, setMessage] = useState("")
  return <section className="space-y-2 rounded-xl border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-semibold">{title}</h2>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={!text} onClick={async () => {
          try { await navigator.clipboard.writeText(text); setMessage("Copied") } catch { setMessage("Clipboard unavailable") }
        }}><Clipboard /> Copy</Button>
        <Button size="sm" variant="outline" onClick={() => downloadText(text, filename)}><Download /> Download</Button>
      </div>
    </div>
    {message && <p role="status" className="text-xs text-zinc-500">{message}</p>}
    {truncated && <p className="text-xs text-amber-500">The result was limited to one million characters.</p>}
    <textarea readOnly value={text} dir="auto" rows={10} className="w-full rounded-lg border bg-transparent p-3 text-sm" />
  </section>
}

export function PdfTool({ capabilities }: { capabilities: DocumentCapabilities | null }) {
  const [operation, setOperation] = useState<Operation>("merge")
  const [files, setFiles] = useState<File[]>([])
  const [pages, setPages] = useState("")
  const [rotation, setRotation] = useState("90")
  const [count, setCount] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [result, setResult] = useState<{ text: string; truncated: boolean } | null>(null)
  const [done, setDone] = useState(false)
  useEffect(() => {
    if (files.length !== 1 || operation === "merge") return
    let cancelled = false
    uploadDocuments("inspect", files).then((r) => r.json()).then((data) => {
      if (!cancelled) setCount(data.pages)
    }).catch((e) => { if (!cancelled) setError(errorMessage(e)) })
    return () => { cancelled = true }
  }, [files, operation])
  function changeFiles(next: File[]) { setFiles(next); setCount(null); setError(""); setResult(null); setDone(false) }
  function changeOperation(next: Operation) {
    setOperation(next); setFiles((prev) => next === "merge" ? prev : prev.slice(0, 1))
    setPages(""); setCount(null); setError(""); setResult(null); setDone(false)
  }
  const needsPages = operation === "extract" || operation === "reorder"
  const canRun = files.length > 0 && (operation !== "merge" || files.length >= 2) && (!needsPages || !!pages.trim())
  return <div className="space-y-4 max-w-3xl">
    <div className="flex flex-wrap gap-2">{OPERATIONS.map(([id, label]) => <Button key={id} size="sm" disabled={busy}
      variant={operation === id ? "secondary" : "outline"} onClick={() => changeOperation(id)}>{label}</Button>)}</div>
    <DocumentFileInput key={operation} files={files} onChange={changeFiles} accept=".pdf" multiple={operation === "merge"} />
    {count !== null && <p className="text-sm text-zinc-500">{count} pages in the source PDF</p>}
    {operation !== "merge" && <div className="space-y-1">
      <label className="text-sm font-medium" htmlFor="pdf-pages">{operation === "split" ? "Page groups" : "Pages"} {needsPages ? "(required)" : "(optional)"}</label>
      <Input id="pdf-pages" value={pages} onChange={(e) => setPages(e.target.value)}
        placeholder={operation === "split" ? "1-3;4-6" : "1,3-5,2"} />
      <p className="text-xs text-zinc-500">{operation === "split" ? "Separate output groups with semicolons. Leave blank for one file per page."
        : operation === "rotate" ? "Only these pages rotate. Leave blank to rotate all pages."
        : needsPages ? "Use 1-based page numbers and ranges. Order determines the output order."
        : "Leave blank to include all pages."}</p>
    </div>}
    {operation === "rotate" && <label className="text-sm">Rotation<select value={rotation} onChange={(e) => setRotation(e.target.value)}
      className="ml-2 rounded-md border bg-background p-2">{["90", "180", "270"].map((n) => <option key={n} value={n}>{n}° clockwise</option>)}</select></label>}
    <Button disabled={!canRun || busy || capabilities?.pdf === false} onClick={async () => {
      setBusy(true); setError(""); setResult(null); setDone(false)
      try {
        const response = await uploadDocuments("pdf", files, { operation, pages, rotation })
        if (operation === "text") setResult(await response.json())
        else { downloadBlob(await response.blob(), operation === "split" ? "split-pdf.zip" : `${operation}.pdf`); setDone(true) }
      } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
    }}>{busy ? "Processing…" : operation === "text" ? "Extract text" : "Process PDF"}</Button>
    {capabilities?.pdf === false && <p className="text-sm text-amber-500">Install the Utilities Python requirements on the server to enable PDF tools.</p>}
    <p className="text-xs text-zinc-500">Originals stay unchanged. Editing a signed PDF can invalidate its signature. Scanned pages need OCR.</p>
    {done && <p role="status" className="text-sm text-emerald-500">Your download is ready.</p>}
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {result && <TextResult text={result.text} truncated={result.truncated} title="Extracted text" filename="pdf-text.txt" />}
  </div>
}

const LANG_NAMES: Record<string, string> = { eng: "English", fas: "Persian", deu: "German", rus: "Russian", heb: "Hebrew" }

export function OcrTool({ capabilities }: { capabilities: DocumentCapabilities | null }) {
  const [files, setFiles] = useState<File[]>([])
  const [language, setLanguage] = useState("eng")
  const [pages, setPages] = useState("")
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const isPdf = files[0]?.name.toLowerCase().endsWith(".pdf")
  const langs = capabilities?.languages ?? []
  const selectedLanguage = langs.includes(language) ? language : langs[0] ?? ""
  return <div className="space-y-4 max-w-3xl">
    <div className="flex gap-2 text-sm text-zinc-500"><FileText className="size-4 shrink-0" /> OCR runs on your RKHS server. Images and scanned PDFs are processed locally.</div>
    <DocumentFileInput files={files} accept=".png,.jpg,.jpeg,.webp,.tif,.tiff,.bmp,.pdf" onChange={(next) => {
      setFiles(next); setResult(null); setError(""); setPages("")
    }} />
    <label className="block text-sm">OCR language<select value={selectedLanguage} onChange={(e) => setLanguage(e.target.value)}
      className="mt-1 block rounded-md border bg-background p-2">{langs.map((l) => <option key={l} value={l}>{LANG_NAMES[l] ?? l}</option>)}</select></label>
    {isPdf && <div className="space-y-1"><label htmlFor="ocr-pages" className="text-sm">PDF pages</label>
      <Input id="ocr-pages" value={pages} onChange={(e) => setPages(e.target.value)} placeholder="1-3,5" />
      <p className="text-xs text-zinc-500">Up to 10 pages. Leave blank for the first 10.</p></div>}
    {capabilities && !capabilities.ocr && <p className="text-sm text-amber-500">Install Tesseract and its language data on the server.</p>}
    {isPdf && capabilities && !capabilities.pdfOcr && <p className="text-sm text-amber-500">PDF OCR also requires Poppler (pdftoppm).</p>}
    <Button disabled={!files.length || !selectedLanguage || busy || !!(isPdf && capabilities && !capabilities.pdfOcr)} onClick={async () => {
      setBusy(true); setError(""); setResult(null)
      try { const r = await uploadDocuments("ocr", files, { language: selectedLanguage, pages }); setResult((await r.json()).text) }
      catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
    }}>{busy ? "Recognizing text…" : "Run OCR"}</Button>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {result !== null && <TextResult text={result} title="Recognized text" filename="ocr-text.txt" />}
  </div>
}
