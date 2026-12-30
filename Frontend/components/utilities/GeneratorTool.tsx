"use client"

import { useRef, useState, type ReactNode } from "react"
import { Clipboard, Download } from "lucide-react"
import { QRCodeSVG } from "qrcode.react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { downloadBlob, downloadText } from "@/lib/utilities-documents"
import {
  ALPHABETS, AMBIGUOUS, GENERATORS, GENERATOR_GROUPS, WORDS, chooseItems, lorem, palette, passphrase,
  randomNumbers, randomString, rollDice, secureToken, type GeneratorGroup, type GeneratorId, type PaletteMode,
} from "@/lib/generators"
import { UuidTool } from "./DeveloperTool"

function message(error: unknown) { return error instanceof Error ? error.message : "Generation failed." }
async function copyText(value: string) {
  if (navigator.clipboard) {
    try { await navigator.clipboard.writeText(value); return } catch { /* try the legacy copy method */ }
  }
  const field = document.createElement("textarea")
  field.value = value; field.style.position = "fixed"; field.style.opacity = "0"
  document.body.appendChild(field); field.select()
  try { if (!document.execCommand("copy")) throw new Error("Clipboard unavailable.") } finally { field.remove() }
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1 text-sm font-medium">{label}{children}</label>
}
function NumberField({ label, value, setValue, min, max }: {
  label: string; value: string; setValue: (v: string) => void; min: number; max: number
}) {
  return <Field label={label}><Input type="number" step="1" min={min} max={max} value={value}
    onChange={(e) => setValue(e.target.value)} className="max-w-40" /></Field>
}
function numberValue(value: string, min: number, max: number) {
  const n = Number(value)
  if (!value.trim() || !Number.isSafeInteger(n) || n < min || n > max) throw new Error("Enter a whole number from " + min + " to " + max + ".")
  return n
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={checked}
    onChange={(e) => onChange(e.target.checked)} className="size-4 accent-cyan-600" />{label}</label>
}
function Select({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: ReactNode }) {
  return <select value={value} onChange={(e) => onChange(e.target.value)}
    className="block w-full max-w-sm rounded-md border bg-background p-2 text-sm">{children}</select>
}
function Output({ value, filename = "generated.txt" }: { value: string; filename?: string }) {
  const [notice, setNotice] = useState("")
  return <div className="space-y-2 rounded-xl border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">Result</h3>
      <div className="flex gap-2"><Button size="sm" variant="outline" onClick={async () => {
        try { await copyText(value); setNotice("Copied") } catch { setNotice("Clipboard unavailable. Select and copy the result.") }
      }}><Clipboard /> Copy</Button>
      <Button size="sm" variant="outline" onClick={() => downloadText(value, filename)}><Download /> Download</Button></div>
    </div>
    {notice && <p role="status" className="text-xs text-zinc-500">{notice}</p>}
    <textarea aria-label="Generated result" value={value} readOnly rows={Math.min(12, Math.max(3, value.split("\n").length))}
      className="w-full rounded-lg border bg-transparent p-3 font-mono text-sm" />
  </div>
}
function ErrorText({ error }: { error: string }) {
  return error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null
}
function GenerateButton({ run }: { run: () => void }) { return <Button onClick={run}>Generate</Button> }

function SecretTool({ id }: { id: "password" | "passphrase" | "token" }) {
  const [length, setLength] = useState(id === "password" ? "20" : id === "passphrase" ? "16" : "32")
  const [count, setCount] = useState("1")
  const [sets, setSets] = useState({ lower: true, upper: true, digits: true, symbols: true })
  const [avoid, setAvoid] = useState(false)
  const [separator, setSeparator] = useState("-")
  const [capitalize, setCapitalize] = useState(false)
  const [format, setFormat] = useState<"base64url" | "hex">("base64url")
  const [prefix, setPrefix] = useState("")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  function run() {
    try {
      const n = numberValue(count, 1, 100)
      let output: string[]
      if (id === "password") {
        const groups = (Object.keys(sets) as (keyof typeof sets)[]).filter((k) => sets[k])
          .map((k) => avoid ? ALPHABETS[k].replace(AMBIGUOUS, "") : ALPHABETS[k])
        if (!groups.length) throw new Error("Select at least one character set.")
        const size = numberValue(length, 8, 1024)
        output = Array.from({ length: n }, () => randomString(size, groups.join(""), groups))
      } else if (id === "passphrase") {
        const size = numberValue(length, 4, 32)
        output = Array.from({ length: n }, () => passphrase(size, separator, capitalize))
      } else {
        const size = numberValue(length, 16, 128)
        if (prefix.length > 32 || !/^[A-Za-z0-9_-]*$/.test(prefix)) throw new Error("Use up to 32 letters, digits, underscores or hyphens for the prefix.")
        output = Array.from({ length: n }, () => prefix + secureToken(size, format))
      }
      setResult(output.join("\n")); setError("")
    } catch (e) { setResult(""); setError(message(e)) }
  }
  return <div className="max-w-3xl space-y-4">
    <div className="flex flex-wrap gap-4">
      <NumberField label={id === "password" ? "Length" : id === "passphrase" ? "Words per phrase" : "Random bytes"}
        value={length} setValue={setLength} min={id === "password" ? 8 : id === "passphrase" ? 4 : 16}
        max={id === "password" ? 1024 : id === "passphrase" ? 32 : 128} />
      <NumberField label="Quantity" value={count} setValue={setCount} min={1} max={100} />
    </div>
    {id === "password" && <>
      <div className="flex flex-wrap gap-4">{(Object.keys(sets) as (keyof typeof sets)[]).map((k) =>
        <Check key={k} label={k} checked={sets[k]} onChange={(v) => setSets((s) => ({ ...s, [k]: v }))} />)}</div>
      <Check label="Exclude ambiguous characters (Il1O0o|)" checked={avoid} onChange={setAvoid} />
    </>}
    {id === "passphrase" && <>
      <Field label="Separator"><Input value={separator} maxLength={8} onChange={(e) => setSeparator(e.target.value)} className="max-w-40" /></Field>
      <Check label="Capitalize words" checked={capitalize} onChange={setCapitalize} />
      <p className="text-xs text-zinc-500">{WORDS.length} words in the local list. Each independent word contributes about {Math.log2(WORDS.length).toFixed(1)} bits of entropy.</p>
    </>}
    {id === "token" && <>
      <Field label="Encoding"><Select value={format} onChange={(v) => setFormat(v as typeof format)}>
        <option value="base64url">Base64url</option><option value="hex">Hexadecimal</option></Select></Field>
      <Field label="Optional prefix"><Input value={prefix} maxLength={32} placeholder="rkhs_" onChange={(e) => setPrefix(e.target.value)} className="max-w-sm" /></Field>
      <p className="text-xs text-zinc-500">Generates random key strings locally. Register keys with your service separately.</p>
    </>}
    <GenerateButton run={run} /><ErrorText error={error} />
    {result && <Output value={result} filename={id + "s.txt"} />}
    <p className="text-xs text-zinc-500">Randomness comes from the browser’s cryptographic random generator. Results are not saved by RKHS.</p>
  </div>
}

function RandomTool({ id }: { id: "string" | "number" | "choice" | "dice" }) {
  const [count, setCount] = useState("5")
  const [length, setLength] = useState("16")
  const [alphabet, setAlphabet] = useState(ALPHABETS.lower + ALPHABETS.upper + ALPHABETS.digits)
  const [min, setMin] = useState("1")
  const [max, setMax] = useState("100")
  const [unique, setUnique] = useState(false)
  const [items, setItems] = useState("")
  const [sides, setSides] = useState("6")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  function run(shuffleAll = false) {
    try {
      const n = numberValue(count, 1, id === "dice" ? 100 : 1000)
      let value: string
      if (id === "string") {
        const size = numberValue(length, 1, 1024)
        if (n * size > 100_000) throw new Error("Generate at most 100,000 characters at once.")
        value = Array.from({ length: n }, () => randomString(size, alphabet)).join("\n")
      } else if (id === "number") {
        value = randomNumbers(numberValue(min, -1_000_000_000, 1_000_000_000),
          numberValue(max, -1_000_000_000, 1_000_000_000), n, unique).join("\n")
      } else if (id === "choice") {
        const list = items.split("\n").map((s) => s.trim()).filter(Boolean)
        const pool = unique || shuffleAll ? Array.from(new Set(list)) : list
        value = chooseItems(pool, shuffleAll ? pool.length : n, unique || shuffleAll).join("\n")
      } else {
        const rolls = rollDice(n, numberValue(sides, 2, 1_000_000))
        value = rolls.join(" + ") + "\nTotal: " + rolls.reduce((a, b) => a + b, 0)
      }
      setResult(value); setError("")
    } catch (e) { setResult(""); setError(message(e)) }
  }
  return <div className="max-w-3xl space-y-4">
    <div className="flex flex-wrap gap-4">
      <NumberField label={id === "dice" ? "Dice" : "Quantity"} value={count} setValue={setCount} min={1} max={id === "dice" ? 100 : 1000} />
      {id === "string" && <NumberField label="Length" value={length} setValue={setLength} min={1} max={1024} />}
      {id === "dice" && <NumberField label="Sides" value={sides} setValue={setSides} min={2} max={1_000_000} />}
      {id === "number" && <>
        <NumberField label="Minimum" value={min} setValue={setMin} min={-1_000_000_000} max={1_000_000_000} />
        <NumberField label="Maximum" value={max} setValue={setMax} min={-1_000_000_000} max={1_000_000_000} /></>}
    </div>
    {id === "string" && <Field label="Character alphabet"><textarea value={alphabet} onChange={(e) => setAlphabet(e.target.value)}
      maxLength={1024} rows={3} className="block w-full rounded-lg border bg-transparent p-3 font-mono text-sm" /></Field>}
    {id === "choice" && <Field label="Items, one per line"><textarea value={items} onChange={(e) => setItems(e.target.value)}
      rows={8} className="block w-full rounded-lg border bg-transparent p-3 text-sm" /></Field>}
    {(id === "number" || id === "choice") && <Check label="Without repeats" checked={unique} onChange={setUnique} />}
    <div className="flex gap-2"><GenerateButton run={() => run()} />
      {id === "choice" && <Button variant="outline" onClick={() => run(true)}>Shuffle list</Button>}</div>
    <ErrorText error={error} />{result && <Output value={result} />}
  </div>
}

function QrTool() {
  const [text, setText] = useState("")
  const [level, setLevel] = useState<"L" | "M" | "Q" | "H">("M")
  const [value, setValue] = useState("")
  const [qrLevel, setQrLevel] = useState<"L" | "M" | "Q" | "H">("M")
  const [error, setError] = useState("")
  const svg = useRef<SVGSVGElement>(null)
  function svgBlob() {
    if (!svg.current) throw new Error("Generate a QR code first.")
    const node = svg.current.cloneNode(true) as SVGSVGElement
    node.setAttribute("xmlns", "http://www.w3.org/2000/svg")
    return new Blob([new XMLSerializer().serializeToString(node)], { type: "image/svg+xml;charset=utf-8" })
  }
  function png() {
    try {
      const url = URL.createObjectURL(svgBlob())
      const image = new Image()
      image.onload = () => {
        try {
          const canvas = document.createElement("canvas")
          canvas.width = canvas.height = 1024
          const context = canvas.getContext("2d")
          if (!context) throw new Error("Canvas is unavailable.")
          context.drawImage(image, 0, 0, 1024, 1024)
          canvas.toBlob((blob) => {
            if (blob) downloadBlob(blob, "qr-code.png")
            else setError("Could not export PNG.")
          }, "image/png")
        } catch (e) { setError(message(e)) } finally { URL.revokeObjectURL(url) }
      }
      image.onerror = () => { URL.revokeObjectURL(url); setError("Could not render the QR image.") }
      image.src = url
    } catch (e) { setError(message(e)) }
  }
  return <div className="max-w-3xl space-y-4">
    <Field label="Text or URL"><textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={2000}
      rows={4} className="block w-full rounded-lg border bg-transparent p-3 text-sm" /></Field>
    <Field label="Error correction"><Select value={level} onChange={(v) => setLevel(v as typeof level)}>
      {([["L", "Low"], ["M", "Medium"], ["Q", "Quartile"], ["H", "High"]] as const).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
    </Select></Field>
    <Button onClick={() => {
      if (!text || new TextEncoder().encode(text).length > 1000) { setError("Enter 1 to 1,000 UTF-8 bytes."); return }
      setValue(text); setQrLevel(level); setError("")
    }}>Generate QR code</Button>
    <ErrorText error={error} />
    {value && <div className="space-y-3">
      <div className="inline-block rounded-xl border bg-white p-3"><QRCodeSVG ref={svg} value={value} level={qrLevel} size={256} marginSize={4} aria-label="Generated QR code" /></div>
      <div className="flex gap-2"><Button variant="outline" onClick={() => {
        try { downloadBlob(svgBlob(), "qr-code.svg"); setError("") } catch (e) { setError(message(e)) }
      }}><Download /> SVG</Button><Button variant="outline" onClick={png}><Download /> PNG</Button></div>
    </div>}
  </div>
}

function LoremTool() {
  const [count, setCount] = useState("3")
  const [unit, setUnit] = useState<"words" | "sentences" | "paragraphs">("paragraphs")
  const [start, setStart] = useState(true)
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  const max = unit === "words" ? 1000 : unit === "sentences" ? 100 : 20
  return <div className="max-w-3xl space-y-4">
    <NumberField label="Count" value={count} setValue={setCount} min={1} max={max} />
    <Field label="Unit"><Select value={unit} onChange={(v) => setUnit(v as typeof unit)}>
      {["words", "sentences", "paragraphs"].map((u) => <option key={u}>{u}</option>)}
    </Select></Field>
    <Check label="Start with Lorem ipsum" checked={start} onChange={setStart} />
    <GenerateButton run={() => {
      try { setResult(lorem(numberValue(count, 1, max), unit, start)); setError("") }
      catch (e) { setError(message(e)) }
    }} />
    <ErrorText error={error} />{result && <Output value={result} filename="lorem-ipsum.txt" />}
  </div>
}

function PaletteTool() {
  const [count, setCount] = useState("5")
  const [mode, setMode] = useState<PaletteMode>("analogous")
  const [base, setBase] = useState("#3b82f6")
  const [colors, setColors] = useState<string[]>([])
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [format, setFormat] = useState<"hex" | "css" | "json">("hex")
  const result = format === "json" ? JSON.stringify(colors, null, 2) : format === "css"
    ? ":root {\n" + colors.map((c, i) => "  --color-" + (i + 1) + ": " + c + ";").join("\n") + "\n}" : colors.join("\n")
  return <div className="max-w-3xl space-y-4">
    <NumberField label="Colors" value={count} setValue={setCount} min={2} max={12} />
    <Field label="Harmony"><Select value={mode} onChange={(v) => setMode(v as PaletteMode)}>
      {["random", "analogous", "complementary", "triadic", "monochromatic"].map((v) => <option key={v}>{v}</option>)}
    </Select></Field>
    {mode !== "random" && <Field label="Base color"><div className="flex items-center gap-2">
      <input type="color" value={base} onChange={(e) => setBase(e.target.value)} className="h-9 w-14 rounded border" />{base}</div></Field>}
    <GenerateButton run={() => {
      try { setColors(palette(numberValue(count, 2, 12), mode, base)); setError(""); setNotice("") }
      catch (e) { setError(message(e)) }
    }} />
    <ErrorText error={error} />
    {colors.length > 0 && <>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{colors.map((color, i) => <button key={i}
        className="overflow-hidden rounded-lg border text-sm" onClick={async () => {
          try { await copyText(color); setNotice("Copied " + color) } catch { setNotice("Clipboard unavailable.") }
        }}><span className="block h-20" style={{ backgroundColor: color }} /><span className="block p-2 font-mono">{color}</span></button>)}</div>
      {notice && <p role="status" className="text-xs text-zinc-500">{notice}</p>}
      <Field label="Export format"><Select value={format} onChange={(v) => setFormat(v as typeof format)}>
        <option value="hex">Hex</option><option value="css">CSS variables</option><option value="json">JSON</option>
      </Select></Field><Output value={result} filename={"palette." + (format === "hex" ? "txt" : format)} />
    </>}
  </div>
}

function GeneratorTool({ id }: { id: GeneratorId }) {
  if (id === "password" || id === "passphrase" || id === "token") return <SecretTool id={id} />
  if (id === "string" || id === "number" || id === "choice" || id === "dice") return <RandomTool id={id} />
  if (id === "uuid") return <UuidTool />
  if (id === "qr") return <QrTool />
  if (id === "lorem") return <LoremTool />
  return <PaletteTool />
}

export default function GeneratorCollection({ group, selected, onSelect }: {
  group: GeneratorGroup; selected: GeneratorId; onSelect: (id: GeneratorId) => void
}) {
  const tools = GENERATORS.filter((t) => t.group === group)
  return <div className="space-y-4">
    <Field label="Generator"><Select value={selected} onChange={(v) => onSelect(v as GeneratorId)}>
      {tools.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </Select></Field>
    <p className="text-sm text-zinc-500">{tools.find((t) => t.id === selected)?.description ?? GENERATOR_GROUPS[group].description}</p>
    <GeneratorTool key={selected} id={selected} />
  </div>
}
