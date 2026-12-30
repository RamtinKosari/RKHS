"use client"

// Full-screen, continuous-scroll PDF reader for the Bookshelf tab.
//
// All pages are laid out vertically in a scroll container (like a real
// reader); pages near the viewport are rendered while distant ones stay as
// lightweight placeholders sized from the first page's aspect ratio, so
// even 500+ page books scroll smoothly.
//
// Clicks/keys work here because this component is mounted INSIDE the
// BookDetail DialogContent subtree (Radix locks pointer events outside it).
//
// Future RAG hooks: ``onDocumentLoad`` exposes the pdf.js document proxy;
// page text extraction (``doc.getPage(n).getTextContent()``) can be layered
// in to build a page index without changing the component contract.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { Document, Page, pdfjs } from "react-pdf"
import "react-pdf/dist/Page/TextLayer.css"
import "react-pdf/dist/Page/AnnotationLayer.css"
import {
  X,
  ChevronLeft,
  ChevronRight,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Loader2,
  FileText,
  Minimize2,
  Highlighter,
  MessageSquare,
  ClipboardList,
  Languages,
  ArrowLeftRight,
  Undo2,
  Redo2,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import PdfResearchPanel, { ColorPicker, type ResearchTab } from "./PdfResearchPanel"
import {
  EMPTY_REVIEW, HIGHLIGHT_COLORS, researchRequest,
  type HighlightColor, type PdfAnnotation, type PdfSelection, type ResearchReview,
  type AnnotationHistory,
} from "@/lib/bookshelf-research"
import { useReadingTimer } from "@/lib/bookshelf-reading-time"

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url
).toString()

const ZOOM_STEPS = [0.5, 0.67, 0.8, 1, 1.25, 1.5, 2, 2.5, 3]
const FIT_PADDING = 48
const PAGE_GAP = 14
/** Pages rendered around the current viewport index. */
const RENDER_WINDOW = 4
const A4_ASPECT = Math.SQRT2 // height / width fallback

export interface PdfReaderProps {
  bookId: string
  /** Book display title (toolbar). */
  title: string
  /** URL that serves the PDF bytes. */
  url: string
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Page to open first (reading resume). */
  initialPage?: number
  /** Known total pages; updated once the document reports its own count. */
  initialPageCount?: number
  /** Persist reading progress (debounced by the parent). */
  onProgress?: (info: { currentPage: number; pageCount: number }) => void
}

export default function PdfReader({
  bookId,
  title,
  url,
  open,
  onOpenChange,
  initialPage = 1,
  initialPageCount,
  onProgress,
}: PdfReaderProps) {
  const [numPages, setNumPages] = useState<number>(initialPageCount ?? 0)
  const [currentPage, setCurrentPage] = useState<number>(Math.max(1, initialPage))
  const [pageDraft, setPageDraft] = useState<string>(String(Math.max(1, initialPage)))
  const [zoomIdx, setZoomIdx] = useState(3) // 1x == fit width
  const [fitWidth, setFitWidth] = useState(true)
  const [aspect, setAspect] = useState<number>(A4_ASPECT)
  const [containerWidth, setContainerWidth] = useState(800)
  const [loadingDoc, setLoadingDoc] = useState(true)
  const [pageMetricsReady, setPageMetricsReady] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const readerRef = useRef<HTMLDivElement | null>(null)
  const initialPageRef = useRef(initialPage)
  const initialCountRef = useRef(initialPageCount)
  const progressRef = useRef(onProgress)
  const [fullscreen, setFullscreen] = useState(false)
  const [tab, setTab] = useState<ResearchTab | null>(null)
  const [selection, setSelection] = useState<PdfSelection | null>(null)
  const [selectionPopup, setSelectionPopup] = useState<{ x: number; y: number } | null>(null)
  const selectingRef = useRef(false)
  const [color, setColor] = useState<HighlightColor>("yellow")
  const [annotations, setAnnotations] = useState<PdfAnnotation[]>([])
  const [history, setHistory] = useState<AnnotationHistory>({ canUndo: false, canRedo: false })
  const [annotationBusy, setAnnotationBusy] = useState(false)
  const mutationRef = useRef(false)
  const [review, setReview] = useState<ResearchReview>(EMPTY_REVIEW)
  const [researchReady, setResearchReady] = useState(false)
  const [researchError, setResearchError] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const tickingRef = useRef(false)
  /** Suppress scroll-driven page tracking while programmatic jumps settle. */
  const jumpUntilRef = useRef(0)
  const resumePendingRef = useRef(true)

  const baseWidth = Math.max(320, containerWidth - FIT_PADDING)
  const renderWidth = fitWidth ? baseWidth : Math.round(baseWidth * ZOOM_STEPS[zoomIdx])
  const pageHeight = Math.round(renderWidth * aspect)
  useReadingTimer(bookId, open)

  // Reset when a new document is opened.
  useEffect(() => {
    if (!open) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCurrentPage(Math.max(1, initialPageRef.current))
    setPageDraft(String(Math.max(1, initialPageRef.current)))
    setNumPages(initialCountRef.current ?? 0)
    setLoadingDoc(true)
    setPageMetricsReady(false)
    resumePendingRef.current = true
    setAspect(A4_ASPECT)
  }, [open, url])

  useEffect(() => { progressRef.current = onProgress }, [onProgress])

  useEffect(() => {
    const changed = () => setFullscreen(document.fullscreenElement === readerRef.current)
    document.addEventListener("fullscreenchange", changed)
    return () => { document.removeEventListener("fullscreenchange", changed) }
  }, [])

  useEffect(() => {
    let cancelled = false
    researchRequest<{ annotations: PdfAnnotation[]; research: Partial<ResearchReview>; history: AnnotationHistory }>(
      `research/${encodeURIComponent(bookId)}`
    ).then((data) => {
      if (cancelled) return
      setAnnotations(data.annotations)
      setHistory(data.history ?? { canUndo: false, canRedo: false })
      setReview({ ...EMPTY_REVIEW, ...data.research })
      setResearchReady(true)
    }).catch((e: Error) => { if (!cancelled) setResearchError(e.message) })
    return () => { cancelled = true }
  }, [bookId])

  useEffect(() => {
    function positionPopup(x: number, y: number) {
      const width = Math.min(190, window.innerWidth - 16)
      setSelectionPopup({ x: Math.max(8, Math.min(x - width / 2, window.innerWidth - width - 8)),
        y: Math.max(8, y >= 58 ? y - 50 : y + 18) })
    }
    function captureSelection() {
      const selected = window.getSelection()
      // Keep the captured selection when a toolbar or panel receives focus.
      if (!selected || selected.isCollapsed || !selected.rangeCount) { setSelectionPopup(null); return }
      const surfaceFor = (node: Node | null) => (node?.nodeType === Node.ELEMENT_NODE ? node as Element : node?.parentElement)?.closest<HTMLElement>("[data-pdf-surface]")
      const surface = surfaceFor(selected.anchorNode)
      if (!surface || !readerRef.current?.contains(surface)) {
        setSelectionPopup(null)
        return
      }
      if (surface !== surfaceFor(selected.focusNode)) { setSelection(null); return }
      const quote = selected.toString().trim()
      if (!quote || quote.length > 4000) { setSelection(null); return }
      const bounds = surface.getBoundingClientRect()
      if (!bounds.width || !bounds.height) return
      const rects = Array.from(selected.getRangeAt(0).getClientRects()).flatMap((r) => {
        const left = Math.max(bounds.left, r.left), top = Math.max(bounds.top, r.top)
        const right = Math.min(bounds.right, r.right), bottom = Math.min(bounds.bottom, r.bottom)
        return right - left > 1 && bottom - top > 1 ? [{ x: (left - bounds.left) / bounds.width,
          y: (top - bounds.top) / bounds.height, width: (right - left) / bounds.width, height: (bottom - top) / bounds.height }] : []
      }).slice(0, 300)
      if (rects.length) {
        setSelection({ page: Number(surface.dataset.pdfSurface), quote, rects })
        if (!selectingRef.current) {
          const boxes = Array.from(selected.getRangeAt(0).getClientRects()).filter((r) => r.width > 1 && r.height > 1)
          const box = boxes.at(-1)
          if (box) positionPopup(box.right, box.top)
        }
      }
    }
    function finishSelection(e: PointerEvent) {
      if (!selectingRef.current) return
      selectingRef.current = false
      captureSelection()
      const selected = window.getSelection()
      const node = selected?.anchorNode
      const surface = (node?.nodeType === Node.ELEMENT_NODE ? node as Element : node?.parentElement)?.closest("[data-pdf-surface]")
      if (selected && !selected.isCollapsed && surface && readerRef.current?.contains(surface)) positionPopup(e.clientX, e.clientY)
    }
    document.addEventListener("selectionchange", captureSelection)
    document.addEventListener("pointerup", finishSelection)
    document.addEventListener("pointercancel", finishSelection)
    return () => {
      document.removeEventListener("selectionchange", captureSelection)
      document.removeEventListener("pointerup", finishSelection)
      document.removeEventListener("pointercancel", finishSelection)
    }
  }, [])

  const clearSelection = () => { window.getSelection()?.removeAllRanges(); setSelection(null); setSelectionPopup(null) }
  const researchPath = `research/${encodeURIComponent(bookId)}`
  function beginMutation() {
    if (mutationRef.current) return false
    mutationRef.current = true
    setAnnotationBusy(true)
    return true
  }
  function finishMutation() { mutationRef.current = false; setAnnotationBusy(false) }
  async function addAnnotation(data: PdfSelection & { comment: string; color: HighlightColor }) {
    if (!beginMutation()) return false
    try {
      const result = await researchRequest<{ annotation: PdfAnnotation; history: AnnotationHistory }>(`${researchPath}/annotations`, "POST", data)
      setHistory(result.history)
      setAnnotations((prev) => [...prev, result.annotation]); setResearchError(null); clearSelection(); setNotice("Saved.")
      return true
    } catch (e) { setResearchError(e instanceof Error ? e.message : "Could not save annotation"); return false }
    finally { finishMutation() }
  }
  async function changeAnnotation(id: string, patch: { comment?: string; color?: HighlightColor }) {
    if (!beginMutation()) return false
    try {
      const result = await researchRequest<{ annotations: PdfAnnotation[]; history: AnnotationHistory }>(`${researchPath}/annotations/${id}`, "PATCH", patch)
      setAnnotations(result.annotations); setHistory(result.history); setResearchError(null); return true
    } catch (e) { setResearchError(e instanceof Error ? e.message : "Could not update annotation"); return false }
    finally { finishMutation() }
  }
  async function deleteAnnotation(id: string) {
    if (!beginMutation()) return false
    try {
      const result = await researchRequest<{ annotations: PdfAnnotation[]; history: AnnotationHistory }>(`${researchPath}/annotations/${id}`, "DELETE")
      setAnnotations(result.annotations); setHistory(result.history); setResearchError(null); return true
    } catch (e) { setResearchError(e instanceof Error ? e.message : "Could not delete annotation"); return false }
    finally { finishMutation() }
  }
  async function travelHistory(direction: "undo" | "redo") {
    if (!beginMutation()) return
    try {
      const result = await researchRequest<{ annotations: PdfAnnotation[]; history: AnnotationHistory }>(
        `${researchPath}/history`, "POST", { direction })
      setAnnotations(result.annotations); setHistory(result.history); setResearchError(null)
      setNotice(direction === "undo" ? "Annotation change undone." : "Annotation change restored.")
    } catch (e) { setResearchError(e instanceof Error ? e.message : "Could not change annotation history") }
    finally { finishMutation() }
  }
  useEffect(() => {
    if (!open) return
    function onHistoryKey(e: KeyboardEvent) {
      if (!(e.ctrlKey || e.metaKey) || e.altKey ||
          ["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName) ||
          (e.target as HTMLElement)?.isContentEditable) return
      const key = e.key.toLowerCase()
      const direction = key === "z" ? (e.shiftKey ? "redo" : "undo") : key === "y" ? "redo" : null
      if (!direction || !(direction === "undo" ? history.canUndo : history.canRedo)) return
      e.preventDefault()
      void travelHistory(direction)
    }
    window.addEventListener("keydown", onHistoryKey)
    return () => window.removeEventListener("keydown", onHistoryKey)
    // History and the book path determine the available actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, history, researchPath])
  async function saveReview(draft: ResearchReview) {
    try {
      const result = await researchRequest<{ research: ResearchReview }>(researchPath, "PUT", draft)
      setReview(result.research); setResearchError(null); return true
    } catch (e) { setResearchError(e instanceof Error ? e.message : "Could not save review"); return false }
  }
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else if (readerRef.current?.requestFullscreen) await readerRef.current.requestFullscreen()
      else setNotice("Browser fullscreen is unavailable on this device.")
    } catch { setNotice("Browser fullscreen is unavailable on this device.") }
  }

  // Measure the viewport so pages fit the width.
  useLayoutEffect(() => {
    if (!open) return
    const el = scrollRef.current
    if (!el) return
    const update = () => setContainerWidth(el.clientWidth || 800)
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [open])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!open || !pageMetricsReady || !numPages || !el || !resumePendingRef.current) return
    const page = Math.min(numPages, Math.max(1, initialPageRef.current))
    resumePendingRef.current = false
    jumpUntilRef.current = Date.now() + 600
    el.scrollTop = page === 1 ? 0 : 24 + (page - 1) * (pageHeight + PAGE_GAP)
    setCurrentPage(page)
    setPageDraft(String(page))
  }, [open, pageMetricsReady, numPages, pageHeight])

  // Persist progress (parent debounces persistence further).
  useEffect(() => {
    if (!open || !numPages) return
    const t = setTimeout(() => {
      progressRef.current?.({ currentPage, pageCount: numPages })
    }, 500)
    return () => clearTimeout(t)
  }, [open, currentPage, numPages])

  const goToPage = useCallback(
    (p: number) => {
      const target = numPages ? Math.min(numPages, Math.max(1, Math.round(p))) : Math.max(1, p)
      setCurrentPage(target)
      setPageDraft(String(target))
      const el = scrollRef.current
      if (el && pageHeight > 0) {
        // Center the target page in the viewport.
        const top = (target - 1) * (pageHeight + PAGE_GAP) - Math.max(0, (el.clientHeight - pageHeight) / 2)
        jumpUntilRef.current = Date.now() + 600
        el.scrollTo({ top: Math.max(0, top), behavior: "smooth" })
      }
    },
    [numPages, pageHeight]
  )

  const stepPage = useCallback(
    (delta: number) => goToPage(currentPage + delta),
    [currentPage, goToPage]
  )

  // Scroll → current page tracking.
  const handleScroll = useCallback(() => {
    if (!numPages || !pageHeight) return
    if (Date.now() < jumpUntilRef.current) return
    if (tickingRef.current) return
    tickingRef.current = true
    requestAnimationFrame(() => {
      tickingRef.current = false
      const el = scrollRef.current
      if (!el) return
      const center = el.scrollTop + el.clientHeight / 2
      const idx = Math.floor(center / (pageHeight + PAGE_GAP)) + 1
      const clamped = Math.min(numPages, Math.max(1, idx))
      if (clamped !== currentPage) {
        setCurrentPage(clamped)
        setPageDraft(String(clamped))
      }
    })
  }, [numPages, pageHeight, currentPage])

  // Keyboard: ←/→ turn pages; everything else (↑/↓/Space/PgUp/PgDn) is left
  // native so the container scrolls naturally once focused.
  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (["INPUT", "TEXTAREA", "SELECT"].includes((e.target as HTMLElement)?.tagName) ||
          (e.target as HTMLElement)?.isContentEditable || !window.getSelection()?.isCollapsed) return
      switch (e.key) {
        case "ArrowRight":
          e.preventDefault()
          stepPage(1)
          break
        case "ArrowLeft":
          e.preventDefault()
          stepPage(-1)
          break
        case "Home":
          e.preventDefault()
          goToPage(1)
          break
        case "End":
          e.preventDefault()
          goToPage(numPages)
          break
        case "+":
        case "=":
          setFitWidth(false)
          setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))
          break
        case "-":
          setFitWidth(false)
          setZoomIdx((i) => Math.max(0, i - 1))
          break
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, stepPage, goToPage, numPages])

  // Which page slots get a real <Page> mounted.
  const renderedRange = useMemo(() => {
    if (!numPages) return new Set<number>()
    const s = new Set<number>()
    for (let i = Math.max(1, currentPage - RENDER_WINDOW); i <= Math.min(numPages, currentPage + RENDER_WINDOW); i++) {
      s.add(i)
    }
    return s
  }, [numPages, currentPage])

  const slots = useMemo(
    () => Array.from({ length: numPages }, (_, i) => i + 1),
    [numPages]
  )

  return (
    <div ref={readerRef} className={cn("fixed inset-0 z-[100] bg-zinc-950 text-zinc-100 flex flex-col", !open && "hidden")}>
      {/* Toolbar */}
      <header className="relative z-10 min-h-12 shrink-0 flex flex-wrap items-center gap-2 px-3 py-1 bg-zinc-900/95 border-b border-zinc-800">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => onOpenChange(false)}
          aria-label="Close reader"
          className="text-zinc-300 hover:text-white"
        >
          <X className="w-4 h-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium truncate">{title}</p>
        </div>

        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              setFitWidth(false)
              setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))
            }}
            aria-label="Zoom in"
            disabled={!fitWidth && zoomIdx >= ZOOM_STEPS.length - 1}
            className="text-zinc-300 hover:text-white"
          >
            <ZoomIn className="w-4 h-4" />
          </Button>
          <span className="text-[10px] tabular-nums text-zinc-500 w-8 text-center">
            {Math.round((renderWidth / baseWidth) * 100)}%
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => {
              setFitWidth(false)
              setZoomIdx((i) => Math.max(0, i - 1))
            }}
            aria-label="Zoom out"
            disabled={!fitWidth && zoomIdx <= 0}
            className="text-zinc-300 hover:text-white"
          >
            <ZoomOut className="w-4 h-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setFitWidth(true)}
            aria-label="Fit width"
            className={cn("text-zinc-300 hover:text-white", fitWidth && "text-white bg-zinc-800")}
          >
            <ArrowLeftRight className="w-4 h-4" />
          </Button>
        </div>

        {/* Page seeker */}
        <div className="flex items-center gap-1 pl-2 border-l border-zinc-800">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => stepPage(-1)}
            disabled={currentPage <= 1}
            aria-label="Previous page"
            className="text-zinc-300 hover:text-white"
          >
            <ChevronLeft className="w-4 h-4" />
          </Button>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const n = parseInt(pageDraft, 10)
              if (!Number.isNaN(n)) goToPage(n)
            }}
            className="flex items-center gap-1"
          >
            <Input
              value={pageDraft}
              onChange={(e) => setPageDraft(e.target.value.replace(/[^\d]/g, ""))}
              onBlur={() => {
                const n = parseInt(pageDraft, 10)
                if (!Number.isNaN(n)) goToPage(n)
                else setPageDraft(String(currentPage))
              }}
              className="h-7 w-14 text-center text-xs tabular-nums bg-zinc-800 border-zinc-700"
              inputMode="numeric"
              aria-label="Go to page"
            />
          </form>
          <span className="text-xs tabular-nums text-zinc-400 whitespace-nowrap">
            / {numPages || "…"}
          </span>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => stepPage(1)}
            disabled={!!numPages && currentPage >= numPages}
            aria-label="Next page"
            className="text-zinc-300 hover:text-white"
          >
            <ChevronRight className="w-4 h-4" />
          </Button>
        </div>
        <div className="flex items-center gap-1 border-l border-zinc-800 pl-2">
          <Button size="icon-sm" variant="ghost" aria-label="Undo annotation change" title="Undo (Ctrl/⌘ Z)"
            disabled={!history.canUndo || annotationBusy} onClick={() => void travelHistory("undo")}><Undo2 className="size-4" /></Button>
          <Button size="icon-sm" variant="ghost" aria-label="Redo annotation change" title="Redo (Ctrl/⌘ Shift Z)"
            disabled={!history.canRedo || annotationBusy} onClick={() => void travelHistory("redo")}><Redo2 className="size-4" /></Button>
          <Button size="icon-sm" variant={tab === "notes" ? "secondary" : "ghost"} aria-label="Highlights and notes"
            onClick={() => setTab(tab === "notes" ? null : "notes")}><MessageSquare className="size-4" /></Button>
          <Button size="icon-sm" variant={tab === "review" ? "secondary" : "ghost"} aria-label="Article review"
            onClick={() => setTab(tab === "review" ? null : "review")}><ClipboardList className="size-4" /></Button>
          <Button size="icon-sm" variant={tab === "translate" ? "secondary" : "ghost"} aria-label="Translate text"
            onMouseDown={(e) => e.preventDefault()} onClick={() => setTab(tab === "translate" ? null : "translate")}><Languages className="size-4" /></Button>
          <Button size="icon-sm" variant="ghost" onClick={toggleFullscreen} aria-label={fullscreen ? "Exit fullscreen" : "Enter fullscreen"}>
            {fullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </Button>
        </div>
      </header>

      {/* Progress rail under the toolbar */}
      <div className="h-0.5 shrink-0 bg-zinc-800 z-10">
        <div
          className="h-full bg-emerald-500 transition-[width] duration-200"
          style={{ width: numPages ? `${(currentPage / numPages) * 100}%` : "0%" }}
        />
      </div>

      <div className="shrink-0 flex flex-wrap items-center gap-2 min-h-9 px-3 py-1 bg-zinc-800 border-b border-zinc-700">
      {selection ? <>
        <Highlighter className="size-4" />
        <ColorPicker color={color} onChange={setColor} />
        <Button size="sm" disabled={!researchReady || annotationBusy} onMouseDown={(e) => e.preventDefault()}
          onClick={() => void addAnnotation({ ...selection, comment: "", color })}>Highlight</Button>
        <Button size="sm" variant="ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => setTab("notes")}>Comment</Button>
        <Button size="sm" variant="ghost" onMouseDown={(e) => e.preventDefault()} onClick={() => setTab("translate")}>Translate</Button>
        <Button size="icon-sm" variant="ghost" onClick={clearSelection} aria-label="Clear selection"><X className="size-4" /></Button>
      </> : <span className="text-xs text-zinc-400">Select text on a page to highlight, comment, or translate.</span>}
      </div>
      {(notice || researchError) && <div role="status" className="shrink-0 flex items-center justify-between bg-zinc-800 px-3 text-xs py-1">
        <span className={researchError ? "text-red-400" : "text-zinc-300"}>{researchError || notice}</span>
        <button aria-label="Dismiss message" onClick={() => { setNotice(""); setResearchError(null) }}><X className="size-3" /></button>
      </div>}

      {/* Continuous page flow */}
      <div className="flex flex-1 min-h-0 flex-col sm:flex-row">
      <div
        ref={scrollRef}
        onScroll={() => { handleScroll(); setSelectionPopup(null) }}
        onPointerDown={() => { selectingRef.current = true; setSelection(null); setSelectionPopup(null) }}
        tabIndex={0}
        className="relative flex-1 min-h-0 overflow-auto outline-none bg-zinc-800 dark:bg-black focus-visible:ring-0"
      >
        {loadingDoc && (
          <div className="fixed inset-0 flex items-center justify-center pointer-events-none pt-12">
            <div className="flex items-center gap-2 text-xs text-zinc-400 bg-zinc-900/90 border border-zinc-800 rounded-md px-3 py-2">
              <Loader2 className="w-4 h-4 animate-spin" />
              Loading PDF…
            </div>
          </div>
        )}
        <Document
          file={url}
          onLoadSuccess={(doc) => {
            setNumPages(doc.numPages)
            setLoadingDoc(false)
            doc
              .getPage(1)
              .then((p) => {
                const vp = p.getViewport({ scale: 1 })
                if (vp.width > 0) setAspect(vp.height / vp.width)
                setPageMetricsReady(true)
              })
              .catch(() => setPageMetricsReady(true))
          }}
          onLoadError={() => setLoadingDoc(false)}
          error={
            <div className="flex flex-col items-center justify-center p-16 text-center text-xs text-rose-400 gap-2">
              <FileText className="w-6 h-6 opacity-60" />
              Failed to load PDF file.
            </div>
          }
        >
          <div
            className="flex flex-col items-center py-6"
            style={{ rowGap: PAGE_GAP }}
          >
            {slots.map((n) =>
              renderedRange.has(n) ? (
                <div
                  key={n}
                  style={{ minHeight: pageHeight }}
                  className="flex items-start justify-center w-full"
                >
                  <div data-pdf-surface={n} className="relative shrink-0" style={{ width: renderWidth }}>
                  <Page
                    pageNumber={n}
                    width={renderWidth}
                    renderTextLayer
                    renderAnnotationLayer
                    loading={
                      <div
                        style={{ height: pageHeight, width: renderWidth }}
                        className="flex items-center justify-center bg-zinc-900 rounded-sm shadow-lg shadow-black/50"
                      >
                        <Loader2 className="w-4 h-4 animate-spin text-zinc-600" />
                      </div>
                    }
                    className="shadow-2xl shadow-black/60 rounded-sm overflow-hidden !mb-0"
                  />
                  {annotations.filter((a) => a.page === n).flatMap((a) => a.rects.map((r, i) => (
                    <span key={`${a.id}-${i}`} aria-hidden className="absolute pointer-events-none z-[3] mix-blend-multiply"
                      style={{ left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.width * 100}%`,
                        height: `${r.height * 100}%`, backgroundColor: HIGHLIGHT_COLORS[a.color] }} />
                  )))}
                  </div>
                </div>
              ) : (
                <div
                  key={n}
                  style={{ height: pageHeight, width: renderWidth }}
                  className="shrink-0 rounded-sm bg-zinc-900/70 ring-1 ring-zinc-800/60 flex items-center justify-center select-none"
                  aria-hidden
                >
                  <span className="text-[10px] tabular-nums text-zinc-700">{n}</span>
                </div>
              )
            )}
          </div>
        </Document>
      </div>
      {selection && selectionPopup && <div role="toolbar" aria-label="Selected text actions"
        className="fixed z-[110] flex items-center gap-1 rounded-lg border border-zinc-600 bg-zinc-900 p-1.5 shadow-xl"
        style={{ left: selectionPopup.x, top: selectionPopup.y }} onMouseDown={(e) => e.preventDefault()}>
        {(Object.keys(HIGHLIGHT_COLORS) as HighlightColor[]).map((c) => <button key={c} type="button"
          aria-label={`Highlight ${c}`} title={`Highlight ${c}`} disabled={!researchReady || annotationBusy}
          className="size-6 rounded-full border border-white/40 hover:ring-2 hover:ring-white disabled:opacity-50"
          style={{ backgroundColor: HIGHLIGHT_COLORS[c].replace(/, \.[\d]+\)/, ", 1)") }}
          onClick={() => { setColor(c); void addAnnotation({ ...selection, comment: "", color: c }) }} />)}
        <button type="button" title="Comment on selection" aria-label="Comment on selection" className="p-1 text-zinc-200 hover:text-white"
          onClick={() => { setSelectionPopup(null); setTab("notes") }}><MessageSquare className="size-4" /></button>
        <button type="button" title="Translate selection" aria-label="Translate selection" className="p-1 text-zinc-200 hover:text-white"
          onClick={() => { setSelectionPopup(null); setTab("translate") }}><Languages className="size-4" /></button>
      </div>}
      {tab && !researchReady && tab !== "translate" && <aside className="p-3 text-xs text-zinc-300">
        {researchError || "Loading research notes…"}
        <button className="ml-2 underline" onClick={() => setTab(null)}>Close</button>
      </aside>}
      {tab && (researchReady || tab === "translate") && <PdfResearchPanel key={researchReady ? "ready" : "loading"} tab={tab} setTab={setTab} page={currentPage} selection={selection}
        annotations={annotations} review={review} error={researchError} onJump={goToPage}
        onAdd={addAnnotation} onChange={changeAnnotation} onDelete={deleteAnnotation} onReview={saveReview} />}
      </div>
    </div>
  )
}
