"use client"

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import { ArrowDownToLine, Columns2, ImagePlus, Maximize, Redo2, RotateCcw, Undo2, Upload, ZoomIn } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { downloadBlob, errorMessage } from "@/lib/utilities-documents"
import { formatBytes, IMAGE_API, imageRequest, type ImageCapabilities, type ImageFormat, type ImageInfo, type ImageOperation, type Region } from "@/lib/image-tools"
import { cn } from "@/lib/utils"

const tabs = ["Editor", "Convert", "Batch", "Colors", "Privacy", "Background"] as const
type Tab = typeof tabs[number]
type SelectionMode = "crop" | "blur" | "pixelate" | "color" | "pan"
const adjustmentNames = ["brightness", "contrast", "exposure", "highlights", "shadows", "saturation", "tint", "temperature", "sharpness"] as const
type Adjustment = typeof adjustmentNames[number]
const zeroAdjust = Object.fromEntries(adjustmentNames.map((k) => [k, 0])) as Record<Adjustment, number>
const formats: ImageFormat[] = ["jpeg", "png", "webp", "bmp", "tiff"]
const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const stem = (name: string) => name.replace(/\.[^.]*$/, "") || "image"
const extension = (fmt: ImageFormat) => fmt === "jpeg" ? "jpg" : fmt

function Field({ title, children }: { title: string; children: ReactNode }) {
  return <label className="space-y-1.5 text-sm"><span className="block text-zinc-500">{title}</span>{children}</label>
}
function Range({ title, value, min = -100, max = 100, step = 1, onChange }: {
  title: string; value: number; min?: number; max?: number; step?: number; onChange: (v: number) => void
}) {
  return <label className="block space-y-1 text-sm"><span className="flex justify-between"><span>{title}</span><span className="tabular-nums text-zinc-500">{value}</span></span>
    <input className="w-full accent-pink-500" type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} /></label>
}
function Panel({ title, children }: { title: string; children: ReactNode }) {
  return <section className="space-y-3 rounded-xl border p-4"><h3 className="font-semibold">{title}</h3>{children}</section>
}
function useObjectUrl(blob: Blob | null) {
  const [url, setUrl] = useState("")
  useEffect(() => {
    if (!blob) { void Promise.resolve().then(() => setUrl("")); return }
    const next = URL.createObjectURL(blob)
    void Promise.resolve().then(() => setUrl(next))
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url
}

export default function ImageTools() {
  const [tab, setTab] = useState<Tab>("Editor")
  const [file, setFile] = useState<File | null>(null)
  const [batchFiles, setBatchFiles] = useState<File[]>([])
  const [watermark, setWatermark] = useState<File | null>(null)
  const [ops, setOps] = useState<ImageOperation[]>([])
  const [redo, setRedo] = useState<ImageOperation[]>([])
  const [draft, setDraft] = useState<ImageOperation | null>(null)
  const [adjust, setAdjust] = useState(zeroAdjust)
  const [levels, setLevels] = useState({ black: 0, white: 255, gamma: 1 })
  const [curve, setCurve] = useState([0, 64, 128, 192, 255])
  const [preview, setPreview] = useState<Blob | null>(null)
  const [original, setOriginal] = useState<Blob | null>(null)
  const previewUrl = useObjectUrl(preview), originalUrl = useObjectUrl(original)
  const [rendered, setRendered] = useState<{ file: File; signature: string } | null>(null)
  const [info, setInfo] = useState<ImageInfo | null>(null)
  const [caps, setCaps] = useState<ImageCapabilities | null>(null)
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [selectionMode, setSelectionMode] = useState<SelectionMode>("pan")
  const [region, setRegion] = useState<Region | null>(null)
  const [zoom, setZoom] = useState(100)
  const [compare, setCompare] = useState<"off" | "side" | "slider">("off")
  const [split, setSplit] = useState(50)
  const [width, setWidth] = useState("")
  const [height, setHeight] = useState("")
  const [locked, setLocked] = useState(true)
  const [angle, setAngle] = useState(0)
  const [canvasColor, setCanvasColor] = useState("#ffffff")
  const [strength, setStrength] = useState(12)
  const [threshold, setThreshold] = useState(128)
  const [format, setFormat] = useState<ImageFormat>("webp")
  const [quality, setQuality] = useState(85)
  const [target, setTarget] = useState("")
  const [strip, setStrip] = useState(true)
  const [batchApply, setBatchApply] = useState(true)
  const [model, setModel] = useState("u2netp")
  const [stampText, setStampText] = useState("")
  const [stampSize, setStampSize] = useState(32)
  const [stampOpacity, setStampOpacity] = useState(70)
  const [stampPosition, setStampPosition] = useState("bottom-right")
  const [picked, setPicked] = useState("")
  const [dragOver, setDragOver] = useState(false)
  const [batchOver, setBatchOver] = useState(false)
  const canvasRef = useRef<HTMLDivElement>(null)
  const imageRef = useRef<HTMLImageElement>(null)
  const startRef = useRef<[number, number] | null>(null)
  const panRef = useRef<[number, number, number, number] | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const effective = draft ? [...ops, draft] : ops

  useEffect(() => {
    const controller = new AbortController()
    fetch(IMAGE_API + "/capabilities", { signal: controller.signal }).then((r) => {
      if (!r.ok) throw new Error("Image server unavailable.")
      return r.json()
    }).then(setCaps).catch((e) => { if (!controller.signal.aborted) setError(errorMessage(e)) })
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    imageRequest("preview", [file], [], null, {}, controller.signal).then(async (r) => setOriginal(await r.blob()))
      .catch(() => { /* The editor preview reports file errors. */ })
    return () => controller.abort()
  }, [file])
  useEffect(() => {
    if (!file) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      setLoading(true); setError("")
      try {
        const response = await imageRequest("preview", [file], draft ? [...ops, draft] : ops, watermark, {}, controller.signal)
        const details = JSON.parse(response.headers.get("X-Image-Info") || "{}") as ImageInfo
        const blob = await response.blob()
        if (!controller.signal.aborted) { setInfo(details); setPreview(blob); setRendered({ file, signature: JSON.stringify(draft ? [...ops, draft] : ops) }) }
      } catch (e) {
        if (!controller.signal.aborted) setError(errorMessage(e))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }, 300)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [file, ops, draft, watermark])

  function selectFile(next: File | undefined) {
    if (!next) return
    if (next.size > 100 * 1024 * 1024) { setError("Choose an image smaller than 100 MB."); return }
    setFile(next); setOps([]); setRedo([]); setDraft(null); setWatermark(null)
    setInfo(null); setRendered(null); setPreview(null); setOriginal(null); setRegion(null); setSelectionMode("pan")
    setAdjust(zeroAdjust); setWidth(""); setHeight(""); setZoom(100); setCompare("off")
    setError(""); setNotice(""); setPicked(""); setTab("Editor")
  }
  function commit(op: ImageOperation) {
    if (!file) return
    if (draft && op !== draft) { setError("Apply or discard the current adjustment first."); return }
    if (ops.length >= 40) { setError("The editor supports 40 operations. Export and reopen to continue."); return }
    setOps((p) => [...p, op]); setRedo([]); setDraft(null); setRegion(null); setSelectionMode("pan")
    setNotice(""); setError("")
  }
  const undo = useCallback(() => {
    if (draft) { setDraft(null); setAdjust(zeroAdjust); setLevels({ black: 0, white: 255, gamma: 1 }); setCurve([0, 64, 128, 192, 255]); return }
    if (!ops.length) return
    setRedo((r) => [...r, ops[ops.length - 1]])
    setOps((p) => p.slice(0, -1)); setRegion(null); setSelectionMode("pan")
  }, [draft, ops])
  const redoEdit = useCallback(() => {
    if (!redo.length) return
    setOps((p) => [...p, redo[redo.length - 1]]); setRedo((p) => p.slice(0, -1)); setDraft(null)
    setRegion(null); setSelectionMode("pan")
  }, [redo])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "z" || (e.target instanceof HTMLElement && ["INPUT", "TEXTAREA"].includes(e.target.tagName))) return
      e.preventDefault(); if (e.shiftKey) redoEdit(); else undo()
    }
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey)
  }, [undo, redoEdit])

  function point(e: ReactPointerEvent<HTMLDivElement>): [number, number] {
    const rect = e.currentTarget.getBoundingClientRect()
    return [Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)), Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))]
  }
  function pointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (compare !== "off" || loading || draft || !previewUrl || rendered?.file !== file || rendered?.signature !== JSON.stringify(effective)) return
    if (selectionMode === "color") {
      const [x, y] = point(e), img = imageRef.current
      if (!img) return
      const canvas = document.createElement("canvas"); canvas.width = img.naturalWidth; canvas.height = img.naturalHeight
      const ctx = canvas.getContext("2d", { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(img, 0, 0)
      const pixel = ctx.getImageData(Math.min(canvas.width - 1, Math.floor(x * canvas.width)), Math.min(canvas.height - 1, Math.floor(y * canvas.height)), 1, 1).data
      setPicked("#" + Array.from(pixel.slice(0, 3)).map((v) => v.toString(16).padStart(2, "0")).join("")); return
    }
    if (selectionMode === "pan") {
      const scroll = scrollRef.current
      if (!scroll || zoom <= 100) return
      panRef.current = [e.clientX, e.clientY, scroll.scrollLeft, scroll.scrollTop]
    } else { startRef.current = point(e); setRegion(null) }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function pointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (panRef.current && scrollRef.current) {
      const [x, y, left, top] = panRef.current
      scrollRef.current.scrollLeft = left + x - e.clientX; scrollRef.current.scrollTop = top + y - e.clientY
    }
    if (!startRef.current) return
    const [x, y] = startRef.current, [xx, yy] = point(e)
    setRegion([Math.min(x, xx), Math.min(y, yy), Math.abs(xx - x), Math.abs(yy - y)])
  }
  function pointerUp() { startRef.current = null; panRef.current = null }
  function selectMode(mode: SelectionMode) { setSelectionMode(mode); setRegion(null); setCompare("off") }
  function applyRegion() {
    if (!region || region[2] < .001 || region[3] < .001) return
    if (selectionMode === "crop") commit({ type: "crop", region })
    if (selectionMode === "blur" || selectionMode === "pixelate") commit({ type: selectionMode, region, value: strength })
  }
  function changeAdjustment(key: Adjustment, value: number) {
    const next = { ...adjust, [key]: value }; setAdjust(next); setDraft({ type: "adjust", ...next })
  }
  function applyDraft() {
    if (!draft) return
    commit(draft); setAdjust(zeroAdjust); setLevels({ black: 0, white: 255, gamma: 1 }); setCurve([0, 64, 128, 192, 255])
  }
  function discardDraft() {
    setDraft(null); setAdjust(zeroAdjust); setLevels({ black: 0, white: 255, gamma: 1 }); setCurve([0, 64, 128, 192, 255])
  }
  function resizeDimension(which: "w" | "h", value: string) {
    if (which === "w") {
      setWidth(value)
      if (locked && info && Number(value) > 0) setHeight(String(Math.max(1, Math.round(Number(value) * info.height / info.width))))
    } else {
      setHeight(value)
      if (locked && info && Number(value) > 0) setWidth(String(Math.max(1, Math.round(Number(value) * info.width / info.height))))
    }
  }
  function applyResize(type: "resize" | "canvas") {
    const w = Number(width || info?.width), h = Number(height || info?.height)
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w > 8192 || h > 8192 || w * h > 24000000) {
      setError("Enter dimensions up to 8192 per side and 24 megapixels."); return
    }
    commit({ type, width: w, height: h, ...(type === "canvas" ? { color: canvasColor } : {}) })
  }
  function setOutputFormat(next: ImageFormat) { setFormat(next); if (next !== "jpeg" && next !== "webp") setTarget("") }
  async function exportImage(kind: "export" | "batch" | "estimate") {
    const files = kind === "batch" ? batchFiles : file ? [file] : []
    if (!files.length) { setError("Choose an image first."); return }
    if (kind === "batch" && (files.length > 20 || files.reduce((n, f) => n + f.size, 0) > 100 * 1024 * 1024)) {
      setError("Batch up to 20 images totaling 100 MB."); return
    }
    if (target && (!Number.isFinite(Number(target)) || Number(target) <= 0)) { setError("Enter a positive target size in KB."); return }
    setBusy(true); setError(""); setNotice("")
    try {
      const response = await imageRequest(kind === "batch" ? "batch" : "export", files, kind === "batch" && !batchApply ? [] : effective,
        watermark, { format, quality: String(quality), targetKB: target || "0", strip: String(strip) })
      const blob = await response.blob()
      const missed = Number(response.headers.get("X-Targets-Missed") || 0)
      const warning = missed ? ` Target size could not be reached for ${missed} image(s).`
        : response.headers.get("X-Target-Met") === "false" ? " Target size could not be reached at minimum quality." : ""
      if (kind !== "estimate") downloadBlob(blob, kind === "batch" ? "rkhs-images.zip" : stem(files[0].name) + "." + extension(format))
      setNotice((kind === "estimate" ? "Estimated export size: " : "Export ready · ") + formatBytes(blob.size) + "." + warning)
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  const dimension = info ? `${info.width} × ${info.height}` : "—"
  const selectionActive = ["crop", "blur", "pixelate"].includes(selectionMode)
  const modelReady = !!(caps?.rembg && caps.models[model])
  const canvasImage = previewUrl && <div ref={canvasRef} className={cn("relative mx-auto select-none", selectionMode !== "pan" && compare === "off" ? "cursor-crosshair" : zoom > 100 && "cursor-grab")}
    style={{ width: `${zoom}%`, touchAction: selectionMode === "pan" ? "pan-x pan-y" : "none" }}
    onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}>
    {/* Blob URLs are generated by the local image API. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img ref={imageRef} src={previewUrl} alt="Edited image preview" draggable={false} className="block h-auto w-full" />
    {compare === "slider" && originalUrl && <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={originalUrl} alt="Original image comparison" draggable={false} className="pointer-events-none absolute inset-0 h-full w-full" style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }} />
      <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white" style={{ left: split + "%" }} /></>}
    {region && <div className="pointer-events-none absolute border-2 border-pink-500 bg-pink-500/15" style={{ left: region[0]*100+"%", top: region[1]*100+"%", width: region[2]*100+"%", height: region[3]*100+"%" }} />}
  </div>

  return <div className="space-y-5">
    {caps && !caps.available && <p role="alert" className="text-sm text-amber-600">Install Backend/requirements-images.txt and restart the backend.</p>}
    <div className={cn("rounded-xl border-2 border-dashed p-5 text-center", dragOver && "border-pink-500 bg-pink-500/10")}
      onDragOver={(e) => { e.preventDefault(); setDragOver(true) }} onDragLeave={() => setDragOver(false)}
      onDrop={(e) => { e.preventDefault(); setDragOver(false); selectFile(e.dataTransfer.files[0]) }}>
      <input ref={fileRef} type="file" accept="image/*,.tif,.tiff,.bmp" className="hidden" onChange={(e) => { selectFile(e.target.files?.[0]); e.target.value = "" }} />
      <ImagePlus className="mx-auto mb-2 size-6 text-pink-500" />
      <p className="text-sm">{file ? file.name : "Drop an image here or choose a file"}</p>
      <Button className="mt-2" variant="outline" size="sm" onClick={() => fileRef.current?.click()}><Upload />{file ? "Change image" : "Choose image"}</Button>
      <p className="mt-2 text-xs text-zinc-500">Single-frame images · up to 100 MB and 24 MP</p>
    </div>
    <div className="flex flex-wrap gap-1 rounded-lg border p-1" role="group" aria-label="Image tools">
      {tabs.map((t) => <Button key={t} size="sm" variant={tab === t ? "secondary" : "ghost"} onClick={() => { setTab(t); setRegion(null); setSelectionMode("pan") }}>{t}</Button>)}
    </div>
    {error && <p role="alert" className="rounded-lg bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
    {notice && <p role="status" className="rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-600 dark:text-emerald-400">{notice}</p>}
    {tab !== "Batch" && file && <section className="space-y-3 rounded-xl border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={undo} disabled={!ops.length && !draft}><Undo2 /> Undo</Button>
        <Button size="sm" variant="outline" onClick={redoEdit} disabled={!redo.length}><Redo2 /> Redo</Button>
        <Button size="sm" variant="ghost" onClick={() => { setOps([]); setRedo([]); discardDraft(); setRegion(null); setSelectionMode("pan") }} disabled={!ops.length && !draft}><RotateCcw /> Reset</Button>
        <div className="ml-auto flex items-center gap-2 text-sm"><ZoomIn className="size-4" />
          <select aria-label="Zoom" className="rounded border bg-background px-2 py-1" value={zoom} onChange={(e) => setZoom(Number(e.target.value))}>
            {[50, 75, 100, 125, 150, 200].map((v) => <option key={v} value={v}>{v}%</option>)}</select></div>
        <select aria-label="Compare view" className="rounded border bg-background px-2 py-1 text-sm" value={compare} onChange={(e) => { setCompare(e.target.value as typeof compare); setRegion(null); setSelectionMode("pan") }}>
          <option value="off">Edited</option><option value="side">Side by side</option><option value="slider">Before / after slider</option></select>
        <Button size="icon-sm" variant="outline" aria-label="Fullscreen preview" onClick={() => { if (scrollRef.current) void scrollRef.current.requestFullscreen().catch(() => setError("Fullscreen is unavailable in this browser.")) }}><Maximize /></Button>
      </div>
      {compare === "slider" && <Range title="Before / after split" value={split} min={0} max={100} onChange={setSplit} />}
      <div ref={scrollRef} className="max-h-[65vh] overflow-auto rounded-lg bg-zinc-200 p-2 dark:bg-zinc-950">
        {compare === "side" && originalUrl ? <div className="grid gap-3 sm:grid-cols-2">
          <div><p className="mb-1 text-xs text-zinc-500">Original</p>{/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={originalUrl} alt="Original image" className="h-auto w-full" /></div>
          <div><p className="mb-1 text-xs text-zinc-500">Edited</p>{/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={previewUrl} alt="Edited image" className="h-auto w-full" /></div></div> : canvasImage || <p className="p-8 text-center text-sm text-zinc-500">Preparing preview…</p>}
      </div>
      <div className="flex flex-wrap justify-between gap-2 text-xs text-zinc-500"><span>{dimension} · {info?.sourceFormat} · {formatBytes(file.size)}</span><span>{loading ? "Updating preview…" : `${ops.length} edits`}</span></div>
      {selectionActive && <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Drag a rectangle on the preview.</span><Button size="sm" disabled={!region || !region[2] || !region[3]} onClick={applyRegion}>Apply {selectionMode}</Button>
        <Button size="sm" variant="ghost" onClick={() => selectMode("pan")}>Cancel</Button></div>}
      {draft && <div className="flex items-center gap-2"><span className="text-sm text-zinc-500">Unapplied adjustment</span>
        <Button size="sm" onClick={applyDraft}>Apply</Button><Button size="sm" variant="ghost" onClick={discardDraft}>Discard</Button></div>}
    </section>}
    {/* PANELS */}
    {tab === "Editor" && <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Transform">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" disabled={!file} onClick={() => commit({ type: "rotate", angle: 90 })}>Rotate right</Button>
          <Button variant="outline" size="sm" disabled={!file} onClick={() => commit({ type: "rotate", angle: -90 })}>Rotate left</Button>
          <Button variant="outline" size="sm" disabled={!file} onClick={() => commit({ type: "flip", axis: "horizontal" })}>Flip horizontal</Button>
          <Button variant="outline" size="sm" disabled={!file} onClick={() => commit({ type: "flip", axis: "vertical" })}>Flip vertical</Button>
          <Button variant="outline" size="sm" disabled={!file} onClick={() => selectMode("crop")}>Crop selection</Button>
        </div>
        <Range title="Custom rotation (degrees)" value={angle} min={-180} max={180} onChange={setAngle} />
        <Button size="sm" variant="outline" disabled={!file || !angle} onClick={() => commit({ type: "rotate", angle })}>Apply rotation</Button>
        <Field title="Crop to aspect ratio">
          <select className="w-full rounded-md border bg-background p-2" value="" disabled={!info || !!draft} onChange={(e) => {
            if (!info) return
            const [a, b] = e.target.value.split(":").map(Number), ratio = a / b, current = info.width / info.height
            const w = current > ratio ? ratio / current : 1, h = current > ratio ? 1 : current / ratio
            commit({ type: "crop", region: [(1-w)/2, (1-h)/2, w, h] })
          }}><option value="" disabled>Choose a centered crop</option>{["1:1", "4:3", "16:9", "9:16", "3:2"].map((r) => <option key={r}>{r}</option>)}</select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field title="Width (px)"><Input type="number" min={1} max={8192} placeholder={String(info?.width ?? "")} value={width} onChange={(e) => resizeDimension("w", e.target.value)} /></Field>
          <Field title="Height (px)"><Input type="number" min={1} max={8192} placeholder={String(info?.height ?? "")} value={height} onChange={(e) => resizeDimension("h", e.target.value)} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={locked} onChange={(e) => setLocked(e.target.checked)} /> Lock aspect ratio</label>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={!file} onClick={() => applyResize("resize")}>Resize image</Button>
          <input type="color" aria-label="Canvas background color" value={canvasColor} onChange={(e) => setCanvasColor(e.target.value)} />
          <Button size="sm" variant="outline" disabled={!file} onClick={() => applyResize("canvas")}>Resize canvas</Button>
          <Button size="sm" variant="ghost" disabled={!file} onClick={() => {
            const w = Number(width || info?.width), h = Number(height || info?.height)
            if (w >= 1 && h >= 1 && w <= 8192 && h <= 8192 && w*h <= 24000000) commit({ type: "canvas", width: w, height: h, color: "#00000000" })
            else setError("Enter valid canvas dimensions.")
          }}>Transparent canvas</Button>
        </div>
      </Panel>
      <Panel title="Adjustments">
        <div className="grid gap-x-4 gap-y-2 sm:grid-cols-2">
          {adjustmentNames.map((key) => <Range key={key} title={label(key)} value={adjust[key]} min={key === "exposure" ? -3 : -100}
            max={key === "exposure" ? 3 : 100} step={key === "exposure" ? .1 : 1}
            onChange={(v) => { if (!draft || draft.type === "adjust") changeAdjustment(key, v) }} />)}
        </div>
        <p className="text-xs text-zinc-500">Adjustments preview live. Apply or discard them above.</p>
      </Panel>
      <Panel title="Filters">
        <div className="flex flex-wrap gap-2">
          {([["grayscale", "Grayscale"], ["sobel", "Sobel"], ["edges", "Edge detection"], ["denoise", "Denoise"]] as const).map(([type, name]) =>
            <Button key={type} variant="outline" size="sm" disabled={!file} onClick={() => commit({ type })}>{name}</Button>)}
          <Button variant="outline" size="sm" disabled={!file} onClick={() => commit({ type: "threshold", value: threshold })}>Binary threshold</Button>
        </div>
        <Range title="Threshold" value={threshold} min={0} max={255} onChange={setThreshold} />
        <Button size="sm" variant="ghost" disabled={!file} onClick={() => commit({ type: "denoise", strength: 2 })}>Strong denoise</Button>
      </Panel>
      <Panel title="Levels and curves">
        <div className="space-y-2">
          {(["black", "white", "gamma"] as const).map((key) => <Range key={key} title={label(key)} value={levels[key]}
            min={key === "gamma" ? .1 : key === "white" ? 1 : 0} max={key === "gamma" ? 5 : key === "black" ? 254 : 255}
            step={key === "gamma" ? .1 : 1} onChange={(v) => {
              if (draft && draft.type !== "levels") return
              const next = { ...levels, [key]: v }; setLevels(next)
              if (next.black < next.white) setDraft({ type: "levels", ...next })
              else setError("White point must be above black point.")
            }} />)}
          <Button size="sm" variant="outline" disabled={!file} onClick={() => {
            if (draft && draft.type !== "levels") return
            if (levels.black >= levels.white) { setError("White point must be above black point."); return }
            setDraft({ type: "levels", ...levels })
          }}>Preview levels</Button>
        </div>
        <p className="text-xs text-zinc-500">Curve output values at five fixed input points</p>
        <div className="grid grid-cols-5 gap-2">{curve.map((v, i) => <Field key={i} title={String([0,64,128,192,255][i])}>
          <Input type="number" min={0} max={255} value={v} onChange={(e) => {
            if (draft && draft.type !== "curves") return
            const next = [...curve]; next[i] = Math.max(0, Math.min(255, Number(e.target.value))); setCurve(next)
            setDraft({ type: "curves", points: next.map((y, j) => [[0,64,128,192,255][j], y]) })
          }} /></Field>)}</div>
        <Button size="sm" variant="outline" disabled={!file} onClick={() => {
          if (!draft || draft.type === "curves") setDraft({ type: "curves", points: curve.map((y, j) => [[0,64,128,192,255][j], y]) })
        }}>Preview curve</Button>
      </Panel>
      <Panel title="Watermark">
        <Field title="Text"><Input value={stampText} maxLength={120} onChange={(e) => setStampText(e.target.value)} placeholder="Copyright or name" /></Field>
        <Range title="Text size" value={stampSize} min={8} max={200} onChange={setStampSize} />
        <Range title="Opacity (%)" value={stampOpacity} min={0} max={100} onChange={setStampOpacity} />
        <Field title="Position"><select className="w-full rounded-md border bg-background p-2" value={stampPosition} onChange={(e) => setStampPosition(e.target.value)}>
          {["top-left", "top-right", "center", "bottom-left", "bottom-right"].map((p) => <option key={p}>{p}</option>)}</select></Field>
        <Button size="sm" disabled={!file || !stampText.trim()} onClick={() => commit({ type: "watermark", text: stampText, size: stampSize, opacity: stampOpacity/100, position: stampPosition })}>Add text watermark</Button>
        <Field title="Image watermark"><Input type="file" accept="image/*" onChange={(e) => {
          const selected = e.target.files?.[0]
          if (!selected) return
          if ([...ops, ...redo].some((op) => op.type === "watermark" && op.image)) { setError("Reset or undo the image watermark before changing its file."); e.target.value = ""; return }
          setWatermark(selected)
        }} /></Field>
        <Button size="sm" variant="outline" disabled={!file || !watermark} onClick={() => commit({ type: "watermark", image: true, opacity: stampOpacity/100, position: stampPosition })}>Add image watermark</Button>
      </Panel>
    </div>}
    {(tab === "Convert" || tab === "Batch") && <Panel title={tab === "Batch" ? "Batch processing" : "Convert and compress"}>
      {tab === "Batch" && <>
        <div className={cn("rounded-lg border-2 border-dashed p-6 text-center", batchOver && "border-pink-500 bg-pink-500/10")}
          onDragOver={(e) => { e.preventDefault(); setBatchOver(true) }} onDragLeave={() => setBatchOver(false)}
          onDrop={(e) => { e.preventDefault(); setBatchOver(false); setBatchFiles(Array.from(e.dataTransfer.files)) }}>
          <p className="mb-2 text-sm">Drop up to 20 images here</p>
          <input aria-label="Choose batch images" type="file" multiple accept="image/*,.tif,.tiff,.bmp" onChange={(e) => setBatchFiles(Array.from(e.target.files ?? []))} />
        </div>
        {batchFiles.length > 0 && <div className="space-y-1 text-sm">{batchFiles.map((f, i) => <div key={i} className="flex items-center justify-between gap-2">
          <span className="truncate">{f.name} · {formatBytes(f.size)}</span><Button variant="ghost" size="sm" onClick={() => setBatchFiles((p) => p.filter((_, n) => n !== i))}>Remove</Button></div>)}</div>}
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={batchApply} onChange={(e) => setBatchApply(e.target.checked)} /> Apply current editor operations to each image</label>
        <p className="text-xs text-zinc-500">Operations and rectangular selections use the same relative coordinates for every image. Total input limit is 100 MB.</p>
      </>}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field title="Output format"><select className="w-full rounded-md border bg-background p-2" value={format} onChange={(e) => setOutputFormat(e.target.value as ImageFormat)}>
          {formats.map((f) => <option key={f} value={f}>{f.toUpperCase()}</option>)}</select></Field>
        <Field title="Target size in KB (optional)"><Input type="number" min="1" disabled={format !== "jpeg" && format !== "webp"} value={target} onChange={(e) => setTarget(e.target.value)} placeholder="No target" /></Field>
      </div>
      {(format === "jpeg" || format === "webp") && <Range title="Quality" value={quality} min={1} max={100} onChange={setQuality} />}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={strip} onChange={(e) => setStrip(e.target.checked)} /> Remove EXIF metadata</label>
      <div className="flex flex-wrap gap-2">
        {tab === "Batch" ? <Button disabled={busy || !batchFiles.length} onClick={() => void exportImage("batch")}><ArrowDownToLine /> Export ZIP</Button> : <>
          <Button disabled={busy || !file} onClick={() => void exportImage("estimate")}>Estimate size</Button>
          <Button disabled={busy || !file} onClick={() => void exportImage("export")}><ArrowDownToLine /> Download image</Button></>}
      </div>
      <p className="text-xs text-zinc-500">JPEG and BMP use a white background for transparent pixels. Target size is best effort.</p>
    </Panel>}
    {tab === "Colors" && <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Color picker and palette">
        <Button size="sm" variant="outline" disabled={!file} onClick={() => selectMode("color")}>Pick a pixel from preview</Button>
        {selectionMode === "color" && <p className="text-sm text-zinc-500">Click anywhere on the preview to sample a color.</p>}
        {picked && <button className="flex items-center gap-2 text-sm" onClick={() => void navigator.clipboard.writeText(picked).then(() => setNotice("Color copied.")).catch(() => setNotice("Clipboard unavailable."))}>
          <span className="size-8 rounded border" style={{ backgroundColor: picked }} />{picked} · Copy</button>}
        <p className="text-sm text-zinc-500">Dominant colors in the edited image</p>
        <div className="flex flex-wrap gap-2">{info?.palette.map((color) => <button key={color} className="space-y-1 text-xs" onClick={() => void navigator.clipboard.writeText(color).then(() => setNotice("Color copied.")).catch(() => setNotice("Clipboard unavailable."))}>
          <span className="block h-10 w-14 rounded border" style={{ backgroundColor: color }} />{color}</button>)}</div>
      </Panel>
      <Panel title="RGB histogram">
        {info ? <svg viewBox="0 0 320 120" className="w-full rounded bg-zinc-950" role="img" aria-label="RGB histogram">
          {info.histogram.map((bins, channel) => {
            const max = Math.max(1, ...info.histogram.flat())
            const points = bins.map((n, i) => `${i*320/31},${118 - n/max*110}`).join(" ")
            return <polyline key={channel} points={points} fill="none" stroke={["#f87171","#4ade80","#60a5fa"][channel]} strokeWidth="2" />
          })}</svg> : <p className="text-sm text-zinc-500">Choose an image to view its histogram.</p>}
        <p className="text-xs text-zinc-500">Red, green and blue distributions from a sampled preview.</p>
      </Panel>
      <Panel title="Image information">
        {info ? <dl className="grid grid-cols-2 gap-2 text-sm">
          {[["Source format", info.sourceFormat], ["Source dimensions", `${info.sourceWidth} × ${info.sourceHeight}`],
            ["Edited dimensions", dimension], ["Source size", formatBytes(info.sourceBytes)]].map(([key, value]) => <div key={key}><dt className="text-zinc-500">{key}</dt><dd>{value}</dd></div>)}
        </dl> : <p className="text-sm text-zinc-500">Choose an image first.</p>}
      </Panel>
      <Panel title="Source metadata">
        {info && Object.keys(info.metadata ?? {}).length ? <dl className="space-y-2 text-sm">
          {Object.entries(info.metadata).map(([key, value]) => <div key={key} className="flex flex-wrap justify-between gap-2">
            <dt className="text-zinc-500">{key}</dt><dd className="break-all">{value}</dd></div>)}
        </dl> : <p className="text-sm text-zinc-500">No supported EXIF fields found.</p>}
        <p className="text-xs text-zinc-500">EXIF is removed by default on export. GPS coordinates are never displayed here.</p>
      </Panel>
    </div>}
    {tab === "Privacy" && <Panel title="Privacy tools">
      <Range title="Blur radius / pixel block size" value={strength} min={1} max={100} onChange={setStrength} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!file} onClick={() => selectMode("blur")}><Columns2 /> Blur selection</Button>
        <Button size="sm" variant="outline" disabled={!file} onClick={() => selectMode("pixelate")}>Pixelate selection</Button>
        <Button size="sm" variant="outline" disabled={!file} onClick={() => commit({ type: "blur", value: strength })}>Blur whole image</Button>
        <Button size="sm" variant="outline" disabled={!file} onClick={() => commit({ type: "pixelate", value: strength })}>Pixelate whole image</Button>
      </div>
      <p className="text-sm text-zinc-500">Export with EXIF removal enabled in Convert. For sensitive information, use a solid redaction in a dedicated editor. Blur and pixelation may leave information recognizable.</p>
      <Button size="sm" onClick={() => setTab("Convert")}>Open export settings</Button>
    </Panel>}
    {tab === "Background" && <Panel title="Local background removal">
      <p className="text-sm text-zinc-500">The server runs the selected model locally. Install the optional dependencies and model first using IMAGE_TOOLS.md. Export as PNG or WebP to keep transparency.</p>
      <Field title="Model"><select className="w-full rounded-md border bg-background p-2" value={model} onChange={(e) => setModel(e.target.value)}>
        {[["u2netp", "U²-Net small"], ["u2net", "U²-Net general"], ["isnet-general-use", "IS-Net general"]].map(([id, name]) => <option key={id} value={id}>{name} {caps?.models[id] ? "· installed" : "· missing"}</option>)}</select></Field>
      <p className="text-sm text-zinc-500">{modelReady ? "Local model is ready." : "The optional runtime or selected model is not installed."}</p>
      <Button size="sm" disabled={!file || !modelReady || busy} onClick={() => { commit({ type: "background", model }); setOutputFormat("png") }}>Remove background</Button>
      <Button size="sm" variant="outline" disabled={!file} onClick={() => setTab("Convert")}>Export transparent image</Button>
    </Panel>}
    {file && !["Convert", "Batch", "Background"].includes(tab) && <div className="flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" onClick={() => setTab("Convert")}><ArrowDownToLine /> Export settings</Button>
    </div>}
  </div>
}
