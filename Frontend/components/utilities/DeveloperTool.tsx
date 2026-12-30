"use client"

import { useEffect, useRef, useState } from "react"
import { ArrowDownUp, Clipboard, Download, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DEVELOPER_TOOLS, DEVELOPER_WORKSPACES, encodeText, transformText, type DeveloperId, type WorkspaceKind } from "@/lib/developer-tools"
import { convertTimestamp, decodeJwt, formatJson, formatXml, formatYaml, makeUuid } from "@/lib/developer-formats"
import { apiUrl } from "@/lib/api"
import { checkResponse, downloadText } from "@/lib/utilities-documents"
import DiffViewer from "./DiffViewer"

function message(error: unknown) { return error instanceof Error ? error.message : "The operation failed." }

function Area({ label, value, onChange, readOnly = false, placeholder = "" }: {
  label: string; value: string; onChange?: (s: string) => void; readOnly?: boolean; placeholder?: string
}) {
  return <label className="block space-y-1 text-sm font-medium">{label}
    <textarea value={value} readOnly={readOnly} onChange={(e) => onChange?.(e.target.value)} placeholder={placeholder}
      spellCheck={false} rows={9} className="block w-full rounded-lg border bg-transparent p-3 font-mono text-sm" />
  </label>
}

function Result({ value, label = "Result" }: { value: string; label?: string }) {
  const [notice, setNotice] = useState("")
  return <div className="space-y-2 rounded-xl border p-4">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{label}</h3>
      <Button size="sm" variant="outline" disabled={!value} onClick={async () => {
        try { await navigator.clipboard.writeText(value); setNotice("Copied") } catch { setNotice("Clipboard unavailable") }
      }}><Clipboard /> Copy</Button>
    </div>
    {notice && <p role="status" className="text-xs text-zinc-500">{notice}</p>}
    <textarea aria-label={label} value={value} readOnly rows={8} className="w-full rounded-lg border bg-transparent p-3 font-mono text-sm" />
  </div>
}

function ErrorText({ error }: { error: string }) {
  return error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null
}

function useWorkspace() {
  const [text, setText] = useState("")
  const [decode, setDecode] = useState(false)
  const [shift, setShift] = useState("3")
  return { text, setText, decode, setDecode, shift, setShift }
}
type Workspace = ReturnType<typeof useWorkspace>

function ConversionTool({ id, workspace }: { id: DeveloperId; workspace: Workspace }) {
  const tool = DEVELOPER_TOOLS.find((t) => t.id === id)!
  const { text, setText, decode, setDecode, shift, setShift } = workspace
  const [result, setResult] = useState<string | null>(null)
  const [error, setError] = useState("")
  const reversible = tool.kind === "encoding" || tool.kind === "cipher"
  const adjustable = id === "caesar" || id === "rotn"
  function run(direction = decode) {
    setError("")
    try {
      if (adjustable && !/^-?\d+$/.test(shift)) throw new Error("Enter a whole-number shift.")
      setResult(tool.kind === "encoding" ? encodeText(id, text, direction) : transformText(id, text, Number(shift), direction))
    } catch (e) { setResult(null); setError(message(e)) }
  }
  return <div className="space-y-4 max-w-4xl">
    {reversible && <div className="flex gap-2">
      {([false, true] as const).map((d) => <Button key={String(d)} size="sm" variant={decode === d ? "secondary" : "outline"}
        onClick={() => { setDecode(d); setResult(null); setError("") }}>{d ? (tool.kind === "cipher" ? "Decrypt" : "Decode") : (tool.kind === "cipher" ? "Encrypt" : "Encode")}</Button>)}
    </div>}
    {adjustable && <label className="block space-y-1 text-sm">Shift
      <Input type="number" step="1" value={shift} onChange={(e) => setShift(e.target.value)} className="w-32" /></label>}
    <Area label="Input" value={text} onChange={(v) => { setText(v); setResult(null) }} />
    <div className="flex flex-wrap gap-2">
      <Button onClick={() => run()}>{id === "random" ? "Randomize" : "Convert"}</Button>
      {reversible && <Button variant="outline" disabled={result === null} onClick={() => {
        if (result !== null) { setText(result); setResult(null); setDecode(!decode); setError("") }
      }}><ArrowDownUp /> Use result as input</Button>}
    </div>
    {id === "nato" && <p className="text-xs text-zinc-500">Letters decode to uppercase. A slash represents a space, and U+ values preserve other characters.</p>}
    {id === "ascii" && <p className="text-xs text-zinc-500">ASCII uses decimal values from 0 to 127.</p>}
    {(id === "binary" || id === "hex" || id === "octal" || id === "base64" || id === "base32") &&
      <p className="text-xs text-zinc-500">Text is encoded as UTF-8. Numeric formats represent bytes.</p>}
    {(id === "sup" || id === "sub" || id === "upside") && <p className="text-xs text-zinc-500">Unsupported characters are left unchanged.</p>}
    {id === "url" && <p className="text-xs text-zinc-500">Encodes a URL component. A plus sign is treated literally when decoding.</p>}
    <ErrorText error={error} />
    {result !== null && <Result value={result} />}
  </div>
}

function Formatter({ id, workspace }: { id: "json" | "yaml" | "xml"; workspace: Workspace }) {
  const { text, setText } = workspace
  const [result, setResult] = useState<string | null>(null)
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")
  function process(action: "format" | "validate" | "compact") {
    setError(""); setNotice(""); setResult(null)
    try {
      if (text.length > 100_000) throw new Error("Input is limited to 100,000 characters.")
      const output = id === "json" ? formatJson(text, action === "compact")
        : id === "yaml" ? formatYaml(text) : formatXml(text, action === "compact")
      if (action === "validate") setNotice("Valid " + id.toUpperCase() + ".")
      else setResult(output)
    } catch (e) { setError(message(e)) }
  }
  return <div className="space-y-4 max-w-4xl">
    <Area label={id.toUpperCase() + " input"} value={text} onChange={(v) => { setText(v); setResult(null); setNotice("") }} />
    <div className="flex gap-2"><Button onClick={() => process("format")}>Format</Button>
      <Button variant="outline" onClick={() => process("validate")}>Validate</Button>
      {id !== "yaml" && <Button variant="outline" onClick={() => process("compact")}>Minify</Button>}</div>
    <ErrorText error={error} />{notice && <p role="status" className="text-sm text-emerald-500">{notice}</p>}
    {result !== null && <Result value={result} />}
  </div>
}

function JwtTool() {
  const [text, setText] = useState("")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  return <div className="space-y-4 max-w-4xl">
    <p className="text-sm text-zinc-500">Decodes locally. The signature is not verified. Do not rely on this tool to authenticate a token.</p>
    <Area label="JWT" value={text} onChange={setText} />
    <Button onClick={() => { try { setResult(JSON.stringify(decodeJwt(text), null, 2)); setError("") }
      catch (e) { setResult(""); setError(message(e)) } }}>Decode JWT</Button>
    <ErrorText error={error} />{result && <Result value={result} label="Decoded token" />}
  </div>
}

function TimestampTool() {
  const [stamp, setStamp] = useState("")
  const [unit, setUnit] = useState<"seconds" | "milliseconds">("seconds")
  const [date, setDate] = useState("")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  function show(d: Date) {
    if (!Number.isFinite(d.getTime())) throw new Error("Enter a valid date.")
    setResult("UTC: " + d.toISOString() + "\nLocal: " + d.toLocaleString() + "\nSeconds: " + Math.floor(d.getTime() / 1000) + "\nMilliseconds: " + d.getTime())
    setError("")
  }
  return <div className="space-y-4 max-w-2xl">
    <div className="flex flex-wrap gap-2"><Input value={stamp} onChange={(e) => setStamp(e.target.value)} placeholder="Unix timestamp" className="flex-1" />
      <select value={unit} onChange={(e) => setUnit(e.target.value as typeof unit)} className="rounded-md border bg-background px-2">
        <option value="seconds">Seconds</option><option value="milliseconds">Milliseconds</option></select>
      <Button onClick={() => { try { show(convertTimestamp(stamp, unit)) } catch (e) { setError(message(e)) } }}>Convert</Button></div>
    <label className="block space-y-1 text-sm">Local date and time
      <Input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} /></label>
    <div className="flex gap-2"><Button variant="outline" onClick={() => { try { show(new Date(date)) } catch (e) { setError(message(e)) } }}>Convert date</Button>
      <Button variant="outline" onClick={() => { const now = new Date(); setStamp(String(unit === "seconds" ? Math.floor(now.getTime() / 1000) : now.getTime())); show(now) }}>Now</Button></div>
    <ErrorText error={error} />{result && <Result value={result} />}
  </div>
}

type RegexMatch = { index: number; value: string; groups: (string | null)[] }
function RegexTool() {
  const [pattern, setPattern] = useState("")
  const [flags, setFlags] = useState("g")
  const [text, setText] = useState("")
  const [matches, setMatches] = useState<RegexMatch[] | null>(null)
  const [limited, setLimited] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const worker = useRef<Worker | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { worker.current?.terminate(); if (timer.current) clearTimeout(timer.current) }, [])
  function run() {
    setError(""); setMatches(null)
    if (pattern.length > 1000 || text.length > 20_000 || !/^[gimsuy]*$/.test(flags)) {
      setError("Use up to 1,000 pattern characters, 20,000 text characters and flags gimsuy."); return
    }
    worker.current?.terminate()
    if (timer.current) clearTimeout(timer.current)
    try {
      const current = new Worker("/regex-worker.js")
      worker.current = current
      setBusy(true)
      const finish = () => { current.terminate(); if (timer.current) clearTimeout(timer.current); setBusy(false) }
      current.onmessage = (event: MessageEvent<{ matches?: RegexMatch[]; limited?: boolean; error?: string }>) => {
        finish()
        if (event.data.error) setError(event.data.error)
        else { setMatches(event.data.matches ?? []); setLimited(!!event.data.limited) }
      }
      current.onerror = () => { finish(); setError("Could not run the regex worker.") }
      timer.current = setTimeout(() => { finish(); setError("Regex timed out. Try a simpler pattern.") }, 1500)
      current.postMessage({ pattern, flags, text })
    } catch (e) { setBusy(false); setError(message(e)) }
  }
  return <div className="space-y-4 max-w-4xl">
    <div className="flex gap-2"><label className="flex-1 space-y-1 text-sm">Pattern
      <Input value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="e.g. \b\w+\b" /></label>
      <label className="w-24 space-y-1 text-sm">Flags<Input value={flags} onChange={(e) => setFlags(e.target.value)} /></label></div>
    <Area label="Test text" value={text} onChange={setText} />
    <Button disabled={busy} onClick={run}>{busy ? "Testing…" : "Test regex"}</Button>
    <p className="text-xs text-zinc-500">JavaScript regex syntax. Global matching is always enabled. Execution stops after 1.5 seconds.</p>
    <ErrorText error={error} />
    {matches && <div className="space-y-2 rounded-xl border p-4">
      <p role="status">{matches.length} matches{limited ? " (first 200 shown)" : ""}</p>
      <div className="max-h-80 overflow-auto space-y-1">{matches.map((m, i) => <div key={i} className="rounded border p-2 text-sm font-mono break-words">
        <span className="text-zinc-500">Index {m.index} </span>{JSON.stringify(m.value)}
        {m.groups.length > 0 && <div className="text-xs text-zinc-500">Groups {JSON.stringify(m.groups)}</div>}
      </div>)}</div>
    </div>}
  </div>
}

function HashTool() {
  const [text, setText] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true); setError(""); setResult("")
    try {
      let response: Response
      if (file) {
        if (file.size > 40 * 1024 * 1024) throw new Error("Files are limited to 40 MB.")
        const form = new FormData(); form.append("file", file)
        response = await fetch(apiUrl("/api/utilities/developer/hash", { absolute: true }), { method: "POST", body: form })
      } else {
        response = await fetch("/api/utilities/developer/hash", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) })
      }
      const data = await (await checkResponse(response)).json()
      setResult(Object.entries(data.hashes).map(([name, hash]) => name.toUpperCase() + ": " + hash).join("\n") + "\nBytes: " + data.bytes)
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  return <div className="space-y-4 max-w-4xl">
    <div className="flex gap-2">{(["Text", "File"] as const).map((m) => <Button key={m} size="sm"
      variant={(m === "File") === !!file ? "secondary" : "outline"} onClick={() => { setFile(m === "File" ? new File([], "") : null); setResult("") }}>{m}</Button>)}</div>
    {file ? <input type="file" onChange={(e) => setFile(e.target.files?.[0] ?? new File([], ""))} /> : <Area label="Text to hash" value={text} onChange={setText} />}
    <Button disabled={busy || !!file && !file.name} onClick={() => void run()}>{busy ? "Hashing…" : "Generate hashes"}</Button>
    <p className="text-xs text-zinc-500">Input is sent to your RKHS server for hashing. Files are limited to 40 MB. MD5, SHA-1 and CRC32 are unsuitable for security verification.</p>
    <ErrorText error={error} />{result && <Result value={result} />}
  </div>
}

export function UuidTool() {
  const [count, setCount] = useState("1")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  return <div className="space-y-4 max-w-2xl">
    <label className="block space-y-1 text-sm">Number of UUIDs (1–100)
      <Input type="number" min="1" max="100" step="1" value={count} onChange={(e) => setCount(e.target.value)} /></label>
    <Button onClick={() => {
      const n = Number(count)
      if (!Number.isInteger(n) || n < 1 || n > 100) { setError("Choose a count from 1 to 100."); return }
      try { setResult(Array.from({ length: n }, makeUuid).join("\n")); setError("") } catch (e) { setError(message(e)) }
    }}>Generate UUID v4</Button>
    <ErrorText error={error} />{result && <><Result value={result} />
      <Button variant="outline" onClick={() => downloadText(result, "uuids.txt")}><Download /> Download</Button></>}
  </div>
}

type HttpResult = { status: number; reason: string; headers: [string, string][]; body: string; base64: boolean; truncated: boolean }
function HttpTool() {
  const [origins, setOrigins] = useState<string[] | null>(null)
  const [url, setUrl] = useState("")
  const [method, setMethod] = useState("GET")
  const [headers, setHeaders] = useState("{}")
  const [body, setBody] = useState("")
  const [result, setResult] = useState<HttpResult | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    fetch("/api/utilities/developer/http-config").then(checkResponse).then((r) => r.json())
      .then((data) => setOrigins(data.origins)).catch((e) => setError(message(e)))
  }, [])
  async function send() {
    setBusy(true); setError(""); setResult(null)
    try {
      const parsed = JSON.parse(headers)
      const response = await checkResponse(await fetch("/api/utilities/developer/http", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url, method, headers: parsed, body: method === "GET" || method === "HEAD" ? "" : body }),
      }))
      setResult(await response.json())
    } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  return <div className="space-y-4 max-w-4xl">
    <div className="rounded-lg border p-3 text-sm">
      {origins === null ? "Loading allowed origins…" : origins.length ? "Allowed origins: " + origins.join(", ")
        : "HTTP testing is disabled. Configure RKHS_HTTP_ALLOWED_ORIGINS on the backend and restart it."}
    </div>
    <div className="flex flex-wrap gap-2">
      <select value={method} onChange={(e) => setMethod(e.target.value)} className="rounded-md border bg-background px-2">
        {["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"].map((m) => <option key={m}>{m}</option>)}</select>
      <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://allowed.example/path" className="min-w-48 flex-1" />
    </div>
    <Area label="Headers (JSON object)" value={headers} onChange={setHeaders} />
    {method !== "GET" && method !== "HEAD" && <Area label="Request body" value={body} onChange={setBody} />}
    <Button disabled={busy || !origins?.length || !url.trim()} onClick={() => void send()}>{busy ? "Sending…" : "Send request"}</Button>
    <p className="text-xs text-zinc-500">Requests run on the server. Redirects are not followed. Use care with methods that change remote data.</p>
    <ErrorText error={error} />
    {result && <div className="space-y-3"><p role="status" className="font-semibold">{result.status} {result.reason}{result.truncated ? " · Response truncated" : ""}</p>
      <Result label="Response headers" value={result.headers.map(([k, v]) => k + ": " + v).join("\n")} />
      <Result label={result.base64 ? "Response body (Base64)" : "Response body"} value={result.body} /></div>}
  </div>
}

export function DeveloperCollection({ kind, selected, onSelect }: {
  kind: WorkspaceKind; selected: DeveloperId; onSelect: (id: DeveloperId) => void
}) {
  const workspace = useWorkspace()
  const tools = DEVELOPER_TOOLS.filter((tool) => tool.kind === kind)
  return <div className="space-y-4">
    <label className="block space-y-1 text-sm font-medium">
      {kind === "format" ? "Format" : "Tool"}
      <select value={selected} onChange={(e) => onSelect(e.target.value as DeveloperId)}
        className="block w-full max-w-sm rounded-md border bg-background p-2 text-sm">
        {tools.map((tool) => <option key={tool.id} value={tool.id}>{tool.name}</option>)}
      </select>
    </label>
    <p className="text-sm text-zinc-500">{tools.find((tool) => tool.id === selected)?.description ?? DEVELOPER_WORKSPACES[kind].description}</p>
    <DeveloperTool key={selected} id={selected} workspace={workspace} />
  </div>
}

export default function DeveloperTool({ id, workspace: shared }: { id: DeveloperId; workspace?: Workspace }) {
  const local = useWorkspace()
  const workspace = shared ?? local
  if (id === "json" || id === "yaml" || id === "xml") return <Formatter id={id} workspace={workspace} />
  if (id === "jwt") return <JwtTool />
  if (id === "timestamp") return <TimestampTool />
  if (id === "diff") return <DiffViewer />
  if (id === "regex") return <RegexTool />
  if (id === "hash") return <HashTool />
  if (id === "uuid") return <UuidTool />
  if (id === "http") return <HttpTool />
  return <ConversionTool id={id} workspace={workspace} />
}
