"use client"

import { useEffect, useState } from "react"
import { X, Trash2, ArrowRight, ArrowLeftRight, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import {
  EMPTY_REVIEW, HIGHLIGHT_COLORS, researchRequest,
  type HighlightColor, type PdfAnnotation, type PdfSelection, type ResearchReview, type TranslationInfo,
} from "@/lib/bookshelf-research"

export type ResearchTab = "notes" | "review" | "translate"

interface Props {
  tab: ResearchTab
  setTab: (tab: ResearchTab | null) => void
  page: number
  selection: PdfSelection | null
  annotations: PdfAnnotation[]
  review: ResearchReview
  error: string | null
  onJump: (page: number) => void
  onAdd: (annotation: PdfSelection & { comment: string; color: HighlightColor }) => Promise<boolean>
  onChange: (id: string, patch: { comment?: string; color?: HighlightColor }) => Promise<boolean>
  onDelete: (id: string) => Promise<boolean>
  onReview: (review: ResearchReview) => Promise<boolean>
}

const REVIEW_FIELDS: { key: keyof ResearchReview; label: string; hint: string }[] = [
  { key: "citation", label: "Citation", hint: "Author, title, year, DOI…" },
  { key: "summary", label: "Summary", hint: "What is the main argument?" },
  { key: "findings", label: "Findings and strengths", hint: "What evidence supports it?" },
  { key: "limitations", label: "Limitations", hint: "What remains uncertain?" },
  { key: "questions", label: "Questions", hint: "What would you investigate next?" },
]

export default function PdfResearchPanel(props: Props) {
  const { tab, setTab } = props
  return (
    <aside className="w-full sm:w-80 shrink-0 border-l border-zinc-700 bg-zinc-900 text-zinc-100 flex flex-col min-h-0 max-h-[45dvh] sm:max-h-none">
      <div className="flex items-center gap-1 p-2 border-b border-zinc-700">
        {(["notes", "review", "translate"] as const).map((t) => (
          <Button key={t} size="sm" variant={tab === t ? "secondary" : "ghost"} onClick={() => setTab(t)}
            className="capitalize">{t}</Button>
        ))}
        <Button size="icon-sm" variant="ghost" className="ml-auto" onClick={() => setTab(null)} aria-label="Close research panel"><X /></Button>
      </div>
      <div className="overflow-y-auto p-3 space-y-4">
        {props.error && <p role="alert" className="text-sm text-red-400">{props.error}</p>}
        <div hidden={tab !== "notes"}><NotesPanel {...props} /></div>
        <div hidden={tab !== "review"}><ReviewPanel review={props.review} onSave={props.onReview} /></div>
        {tab === "translate" && <TranslationPanel selection={props.selection} />}
      </div>
    </aside>
  )
}

function NotesPanel({ page, selection, annotations, onAdd, onChange, onDelete, onJump }: Props) {
  const [comment, setComment] = useState("")
  const [busy, setBusy] = useState(false)
  const [filterPage, setFilterPage] = useState(false)
  const visible = annotations.filter((a) => !filterPage || a.page === page).sort((a, b) => a.page - b.page || a.createdAt - b.createdAt)
  async function addNote() {
    if (!comment.trim()) return
    setBusy(true)
    const ok = await onAdd({ page: selection?.page ?? page, quote: selection?.quote ?? "",
      rects: selection?.rects ?? [], comment: comment.trim(), color: "yellow" })
    if (ok) setComment("")
    setBusy(false)
  }
  return <>
    <div className="space-y-2">
      <p className="text-sm font-medium">{selection ? `Comment on selection · p.${selection.page}` : `Page note · p.${page}`}</p>
      {selection && <blockquote className="text-xs border-l-2 border-amber-400 pl-2 line-clamp-4">{selection.quote}</blockquote>}
      <textarea className="w-full rounded-md border border-zinc-700 bg-zinc-950 p-2 text-sm" rows={3}
        maxLength={12000} placeholder="Write a comment…" value={comment} onChange={(e) => setComment(e.target.value)} />
      <Button size="sm" disabled={busy || !comment.trim()} onClick={addNote}>Save note</Button>
    </div>
    <div className="flex items-center justify-between border-t border-zinc-700 pt-3">
      <span className="text-sm font-medium">Highlights & notes</span>
      <label className="text-xs flex gap-1 items-center"><input type="checkbox" checked={filterPage}
        onChange={(e) => setFilterPage(e.target.checked)} /> This page</label>
    </div>
    {!visible.length && <p className="text-xs text-zinc-400">Select PDF text to highlight it, or add a page note above.</p>}
    {visible.map((a) => <AnnotationCard key={a.id} annotation={a} onChange={onChange} onDelete={onDelete} onJump={onJump} />)}
  </>
}

function AnnotationCard({ annotation: a, onChange, onDelete, onJump }: {
  annotation: PdfAnnotation; onChange: Props["onChange"]; onDelete: Props["onDelete"]; onJump: Props["onJump"]
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(a.comment)
  const [color, setColor] = useState(a.color)
  const [busy, setBusy] = useState(false)
  return <div className="rounded-md border border-zinc-700 p-2 space-y-2">
    <div className="flex items-center justify-between">
      <button className="text-xs text-sky-300 flex items-center gap-1" onClick={() => onJump(a.page)}>Page {a.page} <ArrowRight className="size-3" /></button>
      <Button size="icon-sm" variant="ghost" aria-label="Delete annotation" disabled={busy}
        onClick={async () => { setBusy(true); await onDelete(a.id); setBusy(false) }}><Trash2 className="size-3.5" /></Button>
    </div>
    {a.quote && <blockquote className="border-l-2 pl-2 text-xs whitespace-pre-wrap" style={{ borderColor: HIGHLIGHT_COLORS[a.color] }}>{a.quote}</blockquote>}
    {editing ? <>
      <textarea className="w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-sm" value={draft} maxLength={12000}
        onChange={(e) => setDraft(e.target.value)} rows={3} />
      {a.rects.length > 0 && <ColorPicker color={color} onChange={setColor} />}
      <Button size="sm" disabled={busy} onClick={async () => {
        setBusy(true); if (await onChange(a.id, { comment: draft, color })) setEditing(false); setBusy(false)
      }}>Save</Button>
      <Button size="sm" variant="ghost" onClick={() => { setDraft(a.comment); setColor(a.color); setEditing(false) }}>Cancel</Button>
    </> : <>
      {a.comment && <p className="text-sm whitespace-pre-wrap break-words">{a.comment}</p>}
      <Button size="sm" variant="ghost" onClick={() => { setDraft(a.comment); setColor(a.color); setEditing(true) }}>{a.comment ? "Edit comment" : "Add comment"}</Button>
    </>}
  </div>
}

export function ColorPicker({ color, onChange }: { color: HighlightColor; onChange: (color: HighlightColor) => void }) {
  return <div className="flex items-center gap-1">
    {(Object.keys(HIGHLIGHT_COLORS) as HighlightColor[]).map((c) => <button key={c} type="button"
      aria-label={`Highlight color ${c}`} aria-pressed={color === c}
      onMouseDown={(e) => e.preventDefault()} onClick={() => onChange(c)}
      className={cn("size-5 rounded-full border border-zinc-500", color === c && "ring-2 ring-white")}
      style={{ backgroundColor: HIGHLIGHT_COLORS[c].replace(/, \.[\d]+\)/, ", 1)") }} />)}
  </div>
}

function ReviewPanel({ review, onSave }: { review: ResearchReview; onSave: Props["onReview"] }) {
  const [draft, setDraft] = useState<ResearchReview>({ ...EMPTY_REVIEW, ...review })
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  return <div className="space-y-3">
    <p className="text-xs text-zinc-400">Keep a structured review of this document.</p>
    {REVIEW_FIELDS.map(({ key, label, hint }) => <label key={key} className="block space-y-1">
      <span className="text-xs font-medium">{label}</span>
      <textarea className="w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-sm" rows={key === "citation" ? 2 : 3}
        maxLength={12000} placeholder={hint} value={draft[key]} onChange={(e) => {
          setDraft({ ...draft, [key]: e.target.value }); setMessage("")
        }} />
    </label>)}
    <Button size="sm" disabled={busy} onClick={async () => {
      setBusy(true); if (await onSave(draft)) setMessage("Review saved."); setBusy(false)
    }}>Save review</Button>
    {message && <span className="text-xs text-emerald-400">{message}</span>}
  </div>
}

function TranslationPanel({ selection }: { selection: PdfSelection | null }) {
  const [info, setInfo] = useState<TranslationInfo | null>(null)
  const [text, setText] = useState(selection?.quote ?? "")
  const [source, setSource] = useState("")
  const [target, setTarget] = useState("")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let cancelled = false
    researchRequest<TranslationInfo>("translate/languages").then((data) => {
      if (cancelled) return
      setInfo(data)
      const preferred = data.pairs.find((p) => p.source === "en" && p.target === "fa") ?? data.pairs[0]
      if (preferred) { setSource(preferred.source); setTarget(preferred.target) }
    }).catch((e: Error) => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [])
  const sources = [...new Set(info?.pairs.map((p) => p.source) ?? [])]
  const targets = [...new Set(info?.pairs.filter((p) => p.source === source).map((p) => p.target) ?? [])]
  const name = (code: string) => info?.languages.find((l) => l.code === code)?.name ?? code
  const canSwap = info?.pairs.some((p) => p.source === target && p.target === source)
  const via = info?.indirectPairs?.find((p) => p.source === source && p.target === target)?.via
  return <div className="space-y-3">
    <p className="text-xs text-zinc-400">Translation runs on the RKHS server using installed Argos models.</p>
    {!info && !error && <Loader2 className="size-4 animate-spin" />}
    {info && (!info.available || !info.pairs.length) && <p className="text-xs text-amber-300">{info.error || "No language pairs installed. See the Bookshelf setup guide."}</p>}
    {info?.pairs.length ? <>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs">From<select disabled={busy} className="block w-full bg-zinc-950 border border-zinc-700 rounded p-1" value={source}
          onChange={(e) => { const s = e.target.value; setSource(s); setTarget(info.pairs.find((p) => p.source === s)?.target ?? ""); setResult("") }}>
          {sources.map((s) => <option key={s} value={s}>{name(s)}</option>)}</select></label>
        <label className="text-xs">To<select disabled={busy} className="block w-full bg-zinc-950 border border-zinc-700 rounded p-1" value={target} onChange={(e) => { setTarget(e.target.value); setResult("") }}>
          {targets.map((t) => <option key={t} value={t}>{name(t)}</option>)}</select></label>
      </div>
      <Button size="sm" variant="outline" disabled={!canSwap || busy} onClick={() => { setSource(target); setTarget(source); setResult("") }}>
        <ArrowLeftRight className="size-3.5" /> Swap languages
      </Button>
      {via?.length ? <p className="text-xs text-amber-300">Translates through {via.map(name).join(" and ")}. This can reduce accuracy.</p> : null}
      {selection && <Button size="sm" variant="outline" disabled={busy} onClick={() => { setText(selection.quote); setResult("") }}>Use selected text</Button>}
      <textarea dir="auto" lang={source} disabled={busy} className="w-full rounded border border-zinc-700 bg-zinc-950 p-2 text-sm" rows={5} maxLength={3000}
        value={text} onChange={(e) => { setText(e.target.value); setResult("") }} placeholder="Select or paste text…" />
      <Button size="sm" disabled={busy || !text.trim() || !source || !target} onClick={async () => {
        setBusy(true); setError(""); setResult("")
        try { const data = await researchRequest<{ text: string }>("translate", "POST", { text, source, target }); setResult(data.text) }
        catch (e) { setError(e instanceof Error ? e.message : "Translation failed") }
        finally { setBusy(false) }
      }}>{busy ? "Translating…" : "Translate locally"}</Button>
      {result && <p dir="auto" lang={target} className="text-sm whitespace-pre-wrap rounded border border-zinc-700 p-2">{result}</p>}
    </> : null}
    {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
  </div>
}
