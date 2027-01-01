"use client"

import { useEffect, useRef, useState } from "react"
import Image from "next/image"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { studioApi } from "@/lib/studio-api"
import { Circle, ImagePlus, MousePointer2, MoveUpRight, Pencil, RectangleHorizontal, SquareStack, Trash2, Type } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import type { CreativeKind, Point, Shape } from "@/lib/creative"

type Tool = "select" | "pen" | "rect" | "ellipse" | "line" | "text" | "panel"
const tools = [
  { id: "select", icon: MousePointer2, label: "Select" }, { id: "pen", icon: Pencil, label: "Pen" },
  { id: "rect", icon: RectangleHorizontal, label: "Rectangle" }, { id: "ellipse", icon: Circle, label: "Ellipse" },
  { id: "line", icon: MoveUpRight, label: "Line" }, { id: "text", icon: Type, label: "Text" },
  { id: "panel", icon: SquareStack, label: "Panel" },
] as const
const colors = ["#2563eb", "#16a34a", "#9333ea", "#dc2626", "#d97706", "#64748b", "#111827"]
const shapeId = () => `shape-${Date.now()}-${Math.random().toString(36).slice(2)}`
const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n))
function drawShape(s: Shape) {
  const w = s.w ?? 100, h = s.h ?? 60
  const color = s.color ?? "#2563eb"
  switch (s.type) {
    case "pen": return <polyline points={(s.points ?? []).map(p => `${p.x},${p.y}`).join(" ")} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    case "rect": return <rect x={s.x} y={s.y} width={w} height={h} rx="4" fill={color} fillOpacity=".12" stroke={color} strokeWidth="3" />
    case "ellipse": return <ellipse cx={s.x + w / 2} cy={s.y + h / 2} rx={Math.abs(w / 2)} ry={Math.abs(h / 2)} fill={color} fillOpacity=".12" stroke={color} strokeWidth="3" />
    case "line": return <line x1={s.x} y1={s.y} x2={s.x + w} y2={s.y + h} stroke={color} strokeWidth="3" />
    case "text": return <text x={s.x} y={s.y} fill={color} fontSize="22" dominantBaseline="hanging">{s.text || "Text"}</text>
    case "panel": return <g><rect x={s.x} y={s.y} width={Math.abs(w)} height={Math.abs(h)} rx="8" fill={color} fillOpacity=".1" stroke={color} strokeWidth="2" />
      <text x={s.x + 10} y={s.y + 24} fill={color} fontSize="18">{s.text || "Panel"}</text></g>
    case "image": return s.asset && /^[a-f0-9]{32}\.(png|jpg|webp)$/.test(s.asset)
      ? <image href={`/api/creative/assets/${s.asset}`} x={s.x} y={s.y} width={Math.abs(w)} height={Math.abs(h)} /> : null
  }
}

export default function CreativeCanvas({ shapes, kind, onChange, onUpload }: {
  shapes: Shape[]; kind: CreativeKind; onChange: (shapes: Shape[]) => void; onUpload: (file: File) => Promise<string>
}) {
  const svg = useRef<SVGSVGElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  const drag = useRef<{ start: Point; original?: Shape; id: string; tool: Tool } | null>(null)
  const [tool, setTool] = useState<Tool>("select")
  const [selected, setSelected] = useState<string | null>(null)
  const [color, setColor] = useState(colors[0])
  const [text, setText] = useState("")
  const [error, setError] = useState("")
  const [uploading, setUploading] = useState(false)
  const [assetOpen, setAssetOpen] = useState(false)
  const [assets, setAssets] = useState<string[]>([])
  useEffect(() => {
    let alive = true
    if (assetOpen) studioApi<{ assets: string[] }>("creative/assets")
      .then(d => { if (alive) setAssets(d.assets) })
      .catch(e => { if (alive) setError(e.message) })
    return () => { alive = false }
  }, [assetOpen])
  const chosen = shapes.find(s => s.id === selected)
  function point(e: React.PointerEvent): Point {
    const matrix = svg.current?.getScreenCTM()
    if (!matrix) return { x: 0, y: 0 }
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
    return { x: clamp(p.x, 1000), y: clamp(p.y, 700) }
  }
  function down(e: React.PointerEvent<SVGSVGElement>) {
    if (e.button !== 0) return
    const p = point(e)
    const id = (e.target as Element).closest("[data-shape]")?.getAttribute("data-shape")
    if (tool === "select") {
      setSelected(id || null)
      const original = shapes.find(s => s.id === id)
      if (!original) return
      drag.current = { start: p, original, id: original.id, tool }
    } else {
      const key = shapeId()
      const s: Shape = { id: key, type: tool, x: p.x, y: p.y, w: 0, h: 0, color }
      if (tool === "pen") s.points = [p]
      if (tool === "text" || tool === "panel") s.text = text || (tool === "panel" ? "Panel" : "Text")
      if (tool === "text") { onChange([...shapes, s]); setSelected(key); setTool("select"); return }
      onChange([...shapes, s]); setSelected(key)
      drag.current = { start: p, id: key, tool }
    }
    e.currentTarget.setPointerCapture(e.pointerId)
  }
  function move(e: React.PointerEvent<SVGSVGElement>) {
    const d = drag.current
    if (!d) return
    const p = point(e), dx = p.x - d.start.x, dy = p.y - d.start.y
    onChange(shapes.map(s => {
      if (s.id !== d.id) return s
      if (d.tool === "select" && d.original) return { ...d.original, x: d.original.x + dx, y: d.original.y + dy,
        points: d.original.points?.map(q => ({ x: q.x + dx, y: q.y + dy })) }
      if (d.tool === "pen") return { ...s, points: [...(s.points ?? []), p] }
      if (d.tool === "rect" || d.tool === "ellipse" || d.tool === "panel")
        return { ...s, x: Math.min(d.start.x, p.x), y: Math.min(d.start.y, p.y), w: Math.abs(dx), h: Math.abs(dy) }
      return { ...s, w: dx, h: dy }
    }))
  }
  function finish() { drag.current = null }
  function remove() { if (selected) { onChange(shapes.filter(s => s.id !== selected)); setSelected(null) } }
  function patch(data: Partial<Shape>) { onChange(shapes.map(s => s.id === selected ? { ...s, ...data } : s)) }
  function placeAsset(asset: string) {
    const id = shapeId()
    onChange([...shapes, { id, type: "image", asset, x: 350, y: 230, w: 300, h: 220 }])
    setSelected(id); setTool("select"); setAssetOpen(false)
  }
  async function addImage(file?: File) {
    if (!file) return
    setUploading(true); setError("")
    try {
      const asset = await onUpload(file)
      placeAsset(asset)
    } catch (e) { setError(e instanceof Error ? e.message : "Image upload failed") }
    finally { setUploading(false); if (upload.current) upload.current.value = "" }
  }
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center gap-1 rounded-xl border bg-muted/30 p-2">
      {tools.map(t => <Button key={t.id} size="sm" variant={tool === t.id ? "secondary" : "ghost"} onClick={() => setTool(t.id)} aria-pressed={tool === t.id}><t.icon />{t.label}</Button>)}
      <Button size="sm" variant="outline" disabled={uploading} onClick={() => upload.current?.click()}><ImagePlus /> Image</Button>
      <Button size="sm" variant="outline" onClick={() => setAssetOpen(true)}>Asset library</Button>
      <input ref={upload} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e => void addImage(e.target.files?.[0])} />
      <Button size="sm" variant="ghost" disabled={!selected} onClick={remove}><Trash2 /> Remove</Button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {colors.map(c => <button key={c} aria-label={`Color ${c}`} aria-pressed={color === c} className={cn("size-6 rounded-full border-2", color === c && "ring-2 ring-ring ring-offset-2")} style={{ backgroundColor: c }} onClick={() => setColor(c)} />)}
      {(tool === "text" || tool === "panel") && <Input className="w-48" placeholder="Text to place" value={text} maxLength={200} onChange={e => setText(e.target.value)} />}
      {chosen && <><Input className="w-20" aria-label="Width" type="number" min={1} max={1000} value={Math.round(chosen.w ?? 100)} onChange={e => patch({ w: clamp(Number(e.target.value), 1000) })} />
        <Input className="w-20" aria-label="Height" type="number" min={1} max={700} value={Math.round(chosen.h ?? 60)} onChange={e => patch({ h: clamp(Number(e.target.value), 700) })} />
        {(chosen.type === "text" || chosen.type === "panel") && <Input className="w-48" aria-label="Selected text" value={chosen.text ?? ""} maxLength={200} onChange={e => patch({ text: e.target.value })} />}</>}
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <svg ref={svg} viewBox="0 0 1000 700" tabIndex={0} role="application" aria-label={`${kind} canvas`}
      className="w-full touch-none rounded-xl border bg-white"
      onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
      onKeyDown={e => { if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove() } }}>
      {shapes.map(s => <g key={s.id} data-shape={s.id}>
        {drawShape(s)}
        {selected === s.id && <rect x={Math.min(s.x, s.x + (s.w ?? 100)) - 4} y={Math.min(s.y, s.y + (s.h ?? 30)) - 4}
          width={Math.abs(s.w ?? 100) + 8} height={Math.abs(s.h ?? 30) + 8} fill="none" stroke="#64748b" strokeDasharray="5 4" pointerEvents="none" />}
      </g>)}
    </svg>
    <Dialog open={assetOpen} onOpenChange={setAssetOpen}><DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-xl">
      <DialogHeader><DialogTitle>Project assets</DialogTitle><DialogDescription>Select an uploaded image to place on the canvas.</DialogDescription></DialogHeader>
      {!assets.length && <p className="text-sm text-muted-foreground">Upload an image to add it to the library.</p>}
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">{assets.map(a => <button key={a} aria-label="Place image" className="overflow-hidden rounded-lg border bg-muted" onClick={() => placeAsset(a)}>
        <Image src={`/api/creative/assets/${a}`} alt="Project asset" width={160} height={120} unoptimized className="h-24 w-full object-contain" />
      </button>)}</div>
    </DialogContent></Dialog>
    <p className="text-xs text-muted-foreground">Choose a tool and draw on the canvas. Use Select to move items. Save changes from the document toolbar.</p>
  </div>
}
