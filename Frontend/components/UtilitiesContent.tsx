"use client"

import { useEffect, useMemo, useState } from "react"
import { Activity, ArrowLeft, Binary, Braces, Calculator, CalendarDays, Code2, Dices, FileCode2, FileText, Image as ImageIcon, KeyRound, Landmark, Languages, Network, Palette, Ruler, ScanText, Search, Star, TextCursorInput, Wrench, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { DOCUMENT_API, type DocumentCapabilities } from "@/lib/utilities-documents"
import { PdfTool, OcrTool } from "./utilities/DocumentTools"
import { MarkdownTool, TextTool, ConverterTool, TranslatorTool } from "./utilities/TextTools"
import DeveloperTool, { DeveloperCollection } from "./utilities/DeveloperTool"
import GeneratorCollection from "./utilities/GeneratorTool"
import CalculatorCollection from "./utilities/CalculatorTool"
import ServerCollection from "./utilities/ServerTool"
import ImageTools from "./utilities/ImageTools"
import { DEVELOPER_TOOLS, DEVELOPER_WORKSPACES, isWorkspaceKind, type DeveloperId, type DeveloperKind } from "@/lib/developer-tools"
import { GENERATORS, GENERATOR_GROUPS, type GeneratorGroup, type GeneratorId } from "@/lib/generators"
import { CALCULATORS, CALCULATOR_GROUPS, type CalculatorGroup, type CalculatorId } from "@/lib/calculators"
import { SERVER_TOOLS, SERVER_GROUPS, type ServerGroup, type ServerToolId } from "@/lib/server-tools"

type ToolId = "markdown" | "pdf" | "ocr" | "text" | "convert" | "translate" | "images" | `dev-${DeveloperId}` | `gen-${Exclude<GeneratorId, "uuid">}` | `calc-${CalculatorId}` | `server-${ServerToolId}`
type Tool = { id: ToolId; name: string; description: string; icon: LucideIcon; color: string; category?: "developer" | "generator" | "calculator" | "server" | "images"; kind?: DeveloperKind; generator?: GeneratorId; generatorGroup?: GeneratorGroup; calculator?: CalculatorId; calculatorGroup?: CalculatorGroup; server?: ServerToolId; serverGroup?: ServerGroup }
const GENERATOR_ICONS: Record<GeneratorGroup, LucideIcon> = { secrets: KeyRound, random: Dices, content: Palette }
const CALCULATOR_ICONS: Record<CalculatorGroup, LucideIcon> = { math: Calculator, convert: Ruler, finance: Landmark, time: CalendarDays }
const SERVER_ICONS: Record<ServerGroup, LucideIcon> = { monitor: Activity, diagnostics: Network }
function generatorToolId(id: GeneratorId): ToolId { return id === "uuid" ? "dev-uuid" : `gen-${id}` }
const DEV_ICONS: Record<DeveloperKind, LucideIcon> = {
  encoding: Binary, transform: TextCursorInput, cipher: Code2, format: Braces,
  inspect: Search, compare: FileCode2, generate: Wrench, http: Code2,
}
const DEV_GROUPS: [DeveloperKind, string][] = [
  ["encoding", "Encoders and decoders"], ["transform", "Text transforms"], ["cipher", "Ciphers"],
  ["format", "Formatters"], ["inspect", "Inspection and testing"], ["compare", "Diff tools"],
  ["generate", "Generators"], ["http", "HTTP"],
]
const TOOLS: Tool[] = [
  { id: "text", name: "Text toolkit", description: "Count, clean, transform and compare text.", icon: TextCursorInput, color: "text-emerald-500 bg-emerald-500/10" },
  { id: "markdown", name: "Markdown editor", description: "Write with live preview, import and export documents.", icon: FileCode2, color: "text-sky-500 bg-sky-500/10" },
  { id: "pdf", name: "PDF tools", description: "Merge, split, extract, reorder, rotate and read PDF text.", icon: FileText, color: "text-rose-500 bg-rose-500/10" },
  { id: "ocr", name: "OCR", description: "Extract text from images and scanned PDF pages.", icon: ScanText, color: "text-amber-500 bg-amber-500/10" },
  { id: "convert", name: "Document converter", description: "Convert between plain text, Markdown and HTML.", icon: FileCode2, color: "text-violet-500 bg-violet-500/10" },
  { id: "translate", name: "Offline translator", description: "Translate text using the server’s installed Argos models.", icon: Languages, color: "text-indigo-500 bg-indigo-500/10" },
  { id: "images", name: "Image Tools", description: "Edit, compare, convert and process images locally.", icon: ImageIcon, color: "text-pink-500 bg-pink-500/10", category: "images" },
  ...DEVELOPER_TOOLS.filter((t) => t.id !== "uuid").map((t): Tool => ({
    id: `dev-${t.id}`, name: t.name, description: t.description, icon: DEV_ICONS[t.kind],
    color: "text-cyan-500 bg-cyan-500/10", category: "developer", kind: t.kind,
  })),
  ...GENERATORS.map((t): Tool => ({
    id: generatorToolId(t.id), name: t.name, description: t.description, icon: GENERATOR_ICONS[t.group],
    color: "text-amber-500 bg-amber-500/10", category: "generator", generator: t.id, generatorGroup: t.group,
  })),
  ...CALCULATORS.map((t): Tool => ({
    id: `calc-${t.id}`, name: t.name, description: t.description, icon: CALCULATOR_ICONS[t.group],
    color: "text-violet-500 bg-violet-500/10", category: "calculator", calculator: t.id, calculatorGroup: t.group,
  })),
  ...SERVER_TOOLS.map((t): Tool => ({
    id: `server-${t.id}`, name: t.name, description: t.description, icon: SERVER_ICONS[t.group],
    color: "text-teal-500 bg-teal-500/10", category: "server", server: t.id, serverGroup: t.group,
  })),
]
const PREFS = "rkhs-utilities-documents"

export default function UtilitiesContent() {
  const [active, setActive] = useState<ToolId | null>(null)
  const [query, setQuery] = useState("")
  const [view, setView] = useState<"all" | "favorites" | "recent">("all")
  const [display, setDisplay] = useState<"grouped" | "individual">("grouped")
  const [favorites, setFavorites] = useState<ToolId[]>([])
  const [recent, setRecent] = useState<ToolId[]>([])
  const [loaded, setLoaded] = useState(false)
  const [capabilities, setCapabilities] = useState<DocumentCapabilities | null>(null)
  const [connectionError, setConnectionError] = useState("")
  useEffect(() => {
    void Promise.resolve().then(() => {
      try {
        const saved = JSON.parse(localStorage.getItem(PREFS) ?? "{}")
        const valid = (values: unknown): ToolId[] => Array.isArray(values) ? values.filter((id) => TOOLS.some((t) => t.id === id)) : []
        setFavorites(valid(saved.favorites)); setRecent(valid(saved.recent))
        if (saved.display === "individual" || saved.display === "grouped") setDisplay(saved.display)
      } catch { /* use defaults */ }
      setLoaded(true)
    })
    fetch(`${DOCUMENT_API}/capabilities`).then((r) => {
      if (!r.ok) throw new Error()
      return r.json()
    }).then(setCapabilities).catch(() => setConnectionError("Document server is unavailable. Check the backend connection."))
  }, [])
  useEffect(() => {
    if (loaded) try { localStorage.setItem(PREFS, JSON.stringify({ favorites, recent, display })) } catch { /* storage unavailable */ }
  }, [favorites, recent, display, loaded])
  function openTool(id: ToolId) {
    setActive(id)
    setRecent((prev) => [id, ...prev.filter((item) => item !== id)].slice(0, 12))
  }
  function toggleFavorite(id: ToolId) {
    setFavorites((prev) => prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id])
  }
  const visible = useMemo(() => {
    const order = view === "recent" ? recent : view === "favorites" ? favorites : TOOLS.map((t) => t.id)
    return order.flatMap((id) => {
      const tool = TOOLS.find((t) => t.id === id)
      const workspace = isWorkspaceKind(tool?.kind) ? DEVELOPER_WORKSPACES[tool.kind] : null
      const generatorGroup = tool?.generatorGroup ? GENERATOR_GROUPS[tool.generatorGroup].name : ""
      const calculatorGroup = tool?.calculatorGroup ? CALCULATOR_GROUPS[tool.calculatorGroup].name : ""
      const serverGroup = tool?.serverGroup ? SERVER_GROUPS[tool.serverGroup].name : ""
      return tool && `${tool.name} ${tool.description} ${workspace?.name ?? ""} ${generatorGroup} ${calculatorGroup} ${serverGroup}`.toLowerCase().includes(query.trim().toLowerCase()) ? [tool] : []
    })
  }, [view, recent, favorites, query])
  const tool = TOOLS.find((t) => t.id === active)
  const workspaceKind = isWorkspaceKind(tool?.kind) ? tool.kind : null
  const grouped = display === "grouped" && view === "all"

  return <div className="mx-auto max-w-6xl space-y-6">
    {tool ? <>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" onClick={() => setActive(null)}><ArrowLeft /> Utilities</Button>
        <span className="text-sm text-zinc-500">{tool.category === "images" ? "Image Tools" : tool.category === "developer" ? "Developer Tools" : tool.category === "generator" ? "Generators" : tool.category === "calculator" ? "Calculators" : tool.category === "server" ? "Server Tools" : "Text & Documents"}</span>
      </div>
      <div className="flex items-center gap-3">
        <div className={cn("rounded-xl p-3", tool.color)}><tool.icon className="size-6" /></div>
        <div><h1 className="text-2xl font-semibold tracking-tight">{workspaceKind ? DEVELOPER_WORKSPACES[workspaceKind].name : tool.generatorGroup ? GENERATOR_GROUPS[tool.generatorGroup].name : tool.calculatorGroup ? CALCULATOR_GROUPS[tool.calculatorGroup].name : tool.serverGroup ? SERVER_GROUPS[tool.serverGroup].name : tool.name}</h1>
          <p className="text-sm text-zinc-500">{workspaceKind ? DEVELOPER_WORKSPACES[workspaceKind].description : tool.generatorGroup ? GENERATOR_GROUPS[tool.generatorGroup].description : tool.calculatorGroup ? CALCULATOR_GROUPS[tool.calculatorGroup].description : tool.serverGroup ? SERVER_GROUPS[tool.serverGroup].description : tool.description}</p></div>
        <Button variant="ghost" size="icon" className="ml-auto" aria-label={`Toggle favorite for ${tool.name}`} title={`Favorite ${tool.name}`} aria-pressed={favorites.includes(tool.id)}
          onClick={() => toggleFavorite(tool.id)}><Star className={cn(favorites.includes(tool.id) && "fill-amber-400 text-amber-400")} /></Button>
      </div>
      {connectionError && ["pdf", "ocr", "convert", "translate"].includes(tool.id) && <p role="alert" className="text-sm text-red-500">{connectionError}</p>}
      {active === "images" && <ImageTools />}
      {active === "markdown" && <MarkdownTool />}
      {active === "pdf" && <PdfTool capabilities={capabilities} />}
      {active === "ocr" && <OcrTool capabilities={capabilities} />}
      {active === "text" && <TextTool />}
      {active === "convert" && <ConverterTool />}
      {active === "translate" && <TranslatorTool />}
      {tool.generatorGroup && tool.generator && <GeneratorCollection key={tool.generatorGroup} group={tool.generatorGroup} selected={tool.generator}
        onSelect={(id) => openTool(generatorToolId(id))} />}
      {tool.calculatorGroup && tool.calculator && <CalculatorCollection key={tool.calculatorGroup} group={tool.calculatorGroup} selected={tool.calculator}
        onSelect={(id) => openTool(`calc-${id}`)} />}
      {tool.serverGroup && tool.server && <ServerCollection key={tool.serverGroup} group={tool.serverGroup} selected={tool.server}
        onSelect={(id) => openTool(`server-${id}`)} />}
      {workspaceKind && active && active.startsWith("dev-")
        ? <DeveloperCollection key={workspaceKind} kind={workspaceKind} selected={active.slice(4) as DeveloperId}
            onSelect={(id) => openTool(`dev-${id}`)} />
        : !tool.generator && active && active.startsWith("dev-") && <DeveloperTool key={active} id={active.slice(4) as DeveloperId} />}
    </> : <>
      <div className="space-y-2">
        <div className="flex items-center gap-3"><div className="rounded-xl bg-zinc-900 p-3 text-white dark:bg-zinc-100 dark:text-zinc-900"><Wrench className="size-6" /></div>
          <div><h1 className="text-3xl font-semibold tracking-tight">Utilities</h1><p className="text-sm text-zinc-500">Tools for your home server workspace.</p></div>
        </div>
      </div>
      <section className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-48 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-zinc-500" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search utilities…" className="pl-9" /></div>
          <div className="flex rounded-lg border p-1">
            {(["all", "favorites", "recent"] as const).map((v) => <Button key={v} size="sm" variant={view === v ? "secondary" : "ghost"}
              onClick={() => setView(v)} className="capitalize">{v}</Button>)}
          </div>
          {view === "all" && <div className="flex items-center gap-1 rounded-lg border p-1" role="group" aria-label="Utility display layout">
            {(["grouped", "individual"] as const).map((layout) => <Button key={layout} size="sm"
              variant={display === layout ? "secondary" : "ghost"} aria-pressed={display === layout}
              onClick={() => setDisplay(layout)}>{layout === "grouped" ? "Categorized" : "Show all tools"}</Button>)}
          </div>}
        </div>
        {(["documents", "images", "developer", "generator", "calculator", "server"] as const).map((category) => {
          const images = category === "images", developer = category === "developer", generator = category === "generator", calculator = category === "calculator", server = category === "server"
          const group = visible.filter((t) => category === "documents" ? !t.category : t.category === category)
          return group.length > 0 && <div key={category} className="space-y-3">
          <div><h2 className="text-xl font-semibold">{images ? "Image Tools" : developer ? "Developer Tools" : generator ? "Generators" : calculator ? "Calculators" : server ? "Server Tools" : "Text & Documents"}</h2>
            <p className="text-sm text-zinc-500">{images ? "Edit, convert and inspect images on your server." : developer ? "Encode, format, inspect and test data." : generator ? "Generate secrets, random data and content." : calculator ? "Calculate, convert and estimate values." : server ? "Monitor and diagnose your home server." : "Write, convert and work with documents."}</p></div>
          {developer && grouped && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {DEV_GROUPS.map(([kind]) => {
              const matches = group.filter((t) => t.kind === kind)
              if (!isWorkspaceKind(kind) || !matches.length) return null
              const collection = DEVELOPER_WORKSPACES[kind]
              const Icon = DEV_ICONS[kind]
              return <button key={kind} className="rounded-xl border bg-white p-5 text-left space-y-3 transition-colors hover:border-zinc-400 dark:bg-zinc-900"
                onClick={() => openTool(matches[0].id)}>
                <div className="inline-flex rounded-lg bg-cyan-500/10 p-2.5 text-cyan-500"><Icon className="size-5" /></div>
                <div><h3 className="font-semibold">{collection.name}</h3>
                  <p className="mt-1 text-sm text-zinc-500">{collection.description}</p>
                  <p className="mt-1 text-xs text-zinc-500">{query.trim() ? "Matches: " + matches.map((t) => t.name).join(", ") : matches.length + " tools"}</p></div>
              </button>
            })}
          </div>}
          {generator && grouped && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(Object.keys(GENERATOR_GROUPS) as GeneratorGroup[]).map((kind) => {
              const matches = group.filter((t) => t.generatorGroup === kind)
              if (!matches.length) return null
              const collection = GENERATOR_GROUPS[kind], Icon = GENERATOR_ICONS[kind]
              return <button key={kind} className="rounded-xl border bg-white p-5 text-left space-y-3 transition-colors hover:border-zinc-400 dark:bg-zinc-900"
                onClick={() => openTool(matches[0].id)}>
                <div className="inline-flex rounded-lg bg-amber-500/10 p-2.5 text-amber-500"><Icon className="size-5" /></div>
                <div><h3 className="font-semibold">{collection.name}</h3>
                  <p className="mt-1 text-sm text-zinc-500">{collection.description}</p>
                  <p className="mt-1 text-xs text-zinc-500">{query.trim() ? "Matches: " + matches.map((t) => t.name).join(", ") : matches.length + " tools"}</p></div>
              </button>
            })}
          </div>}
          {calculator && grouped && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(Object.keys(CALCULATOR_GROUPS) as CalculatorGroup[]).map((kind) => {
              const matches = group.filter((t) => t.calculatorGroup === kind)
              if (!matches.length) return null
              const collection = CALCULATOR_GROUPS[kind], Icon = CALCULATOR_ICONS[kind]
              return <button key={kind} className="rounded-xl border bg-white p-5 text-left space-y-3 transition-colors hover:border-zinc-400 dark:bg-zinc-900"
                onClick={() => openTool(matches[0].id)}>
                <div className="inline-flex rounded-lg bg-violet-500/10 p-2.5 text-violet-500"><Icon className="size-5" /></div>
                <div><h3 className="font-semibold">{collection.name}</h3>
                  <p className="mt-1 text-sm text-zinc-500">{collection.description}</p>
                  <p className="mt-1 text-xs text-zinc-500">{query.trim() ? "Matches: " + matches.map((t) => t.name).join(", ") : matches.length + " tools"}</p></div>
              </button>
            })}
          </div>}
          {server && grouped && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(Object.keys(SERVER_GROUPS) as ServerGroup[]).map((kind) => {
              const matches = group.filter((t) => t.serverGroup === kind)
              if (!matches.length) return null
              const collection = SERVER_GROUPS[kind], Icon = SERVER_ICONS[kind]
              return <button key={kind} className="rounded-xl border bg-white p-5 text-left space-y-3 transition-colors hover:border-zinc-400 dark:bg-zinc-900"
                onClick={() => openTool(matches[0].id)}>
                <div className="inline-flex rounded-lg bg-teal-500/10 p-2.5 text-teal-500"><Icon className="size-5" /></div>
                <div><h3 className="font-semibold">{collection.name}</h3>
                  <p className="mt-1 text-sm text-zinc-500">{collection.description}</p>
                  <p className="mt-1 text-xs text-zinc-500">{query.trim() ? "Matches: " + matches.map((t) => t.name).join(", ") : matches.length + " tools"}</p></div>
              </button>
            })}
          </div>}
          {(!(generator || calculator || server) || !grouped) &&
          (developer ? DEV_GROUPS.map(([kind, label]) => ({ kind, label, tools: group.filter((t) => t.kind === kind) }))
            : generator ? (Object.keys(GENERATOR_GROUPS) as GeneratorGroup[]).map((kind) => ({
                kind: undefined, label: GENERATOR_GROUPS[kind].name, tools: group.filter((t) => t.generatorGroup === kind),
              }))
            : calculator ? (Object.keys(CALCULATOR_GROUPS) as CalculatorGroup[]).map((kind) => ({
                kind: undefined, label: CALCULATOR_GROUPS[kind].name, tools: group.filter((t) => t.calculatorGroup === kind),
              }))
            : server ? (Object.keys(SERVER_GROUPS) as ServerGroup[]).map((kind) => ({
                kind: undefined, label: SERVER_GROUPS[kind].name, tools: group.filter((t) => t.serverGroup === kind),
              }))
            : [{ kind: undefined, label: "", tools: group }])
            .filter((part) => part.tools.length > 0 && !(developer && grouped && isWorkspaceKind(part.kind))).map((part) =>
          <div key={part.label} className="space-y-2">
          {part.label && <h3 className="text-sm font-semibold text-zinc-500">{part.label}</h3>}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {part.tools.map((t) => <div key={t.id} className="relative rounded-xl border bg-white dark:bg-zinc-900 transition-colors hover:border-zinc-400">
            <button className="w-full h-full rounded-xl p-5 text-left space-y-3 focus-visible:outline-2" onClick={() => openTool(t.id)}>
              <div className={cn("inline-flex rounded-lg p-2.5", t.color)}><t.icon className="size-5" /></div>
              <div><h3 className="font-semibold">{t.name}</h3><p className="mt-1 text-sm text-zinc-500">{t.description}</p></div>
            </button>
            <Button className="absolute right-3 top-3" size="icon-sm" variant="ghost" aria-label={`Favorite ${t.name}`}
              aria-pressed={favorites.includes(t.id)} onClick={() => toggleFavorite(t.id)}>
              <Star className={cn(favorites.includes(t.id) && "fill-amber-400 text-amber-400")} />
            </Button>
          </div>)}
          </div></div>)}
          </div>
        })}
        {!visible.length && <p className="rounded-lg border border-dashed p-6 text-sm text-zinc-500">No tools here yet. Try another view or search.</p>}
      </section>
    </>}
  </div>
}
