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
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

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
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const tickingRef = useRef(false)
  /** Suppress scroll-driven page tracking while programmatic jumps settle. */
  const jumpUntilRef = useRef(0)

  const baseWidth = Math.max(320, containerWidth - FIT_PADDING)
  const renderWidth = fitWidth ? baseWidth : Math.round(baseWidth * ZOOM_STEPS[zoomIdx])
  const pageHeight = Math.round(renderWidth * aspect)

  // Reset when a new document is opened.
  useEffect(() => {
    if (!open) return
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCurrentPage(Math.max(1, initialPage))
    setPageDraft(String(Math.max(1, initialPage)))
    setNumPages(initialPageCount ?? 0)
    setLoadingDoc(true)
    setAspect(A4_ASPECT)
  }, [open, url, initialPage, initialPageCount])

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

  // Persist progress (parent debounces persistence further).
  useEffect(() => {
    if (!open || !onProgress || !numPages) return
    const t = setTimeout(() => {
      onProgress({ currentPage, pageCount: numPages })
    }, 500)
    return () => clearTimeout(t)
  }, [open, currentPage, numPages, onProgress])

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
      if ((e.target as HTMLElement)?.tagName === "INPUT") return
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
    <div className={cn("fixed inset-0 z-[100] bg-zinc-950 text-zinc-100", !open && "hidden")}>
      {/* Toolbar */}
      <header className="absolute top-0 inset-x-0 z-10 h-12 flex items-center gap-2 px-3 bg-zinc-900/95 border-b border-zinc-800 backdrop-blur supports-[backdrop-filter]:bg-zinc-900/80">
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
            <Maximize2 className="w-4 h-4" />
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
      </header>

      {/* Progress rail under the toolbar */}
      <div className="absolute top-12 inset-x-0 h-0.5 bg-zinc-800 z-10">
        <div
          className="h-full bg-emerald-500 transition-[width] duration-200"
          style={{ width: numPages ? `${(currentPage / numPages) * 100}%` : "0%" }}
        />
      </div>

      {/* Continuous page flow */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        tabIndex={0}
        className="absolute inset-x-0 top-12 bottom-0 overflow-y-auto outline-none bg-zinc-800 dark:bg-black focus-visible:ring-0"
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
              })
              .catch(() => {})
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
                  <Page
                    pageNumber={n}
                    width={renderWidth}
                    renderTextLayer={false}
                    renderAnnotationLayer={false}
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
    </div>
  )
}
