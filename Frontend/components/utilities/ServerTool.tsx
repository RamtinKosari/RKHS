"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { checkResponse, errorMessage } from "@/lib/utilities-documents"
import {
  SERVER_GROUPS, SERVER_TOOLS, counterRate, formatBytes, type ServerGroup, type ServerToolId,
} from "@/lib/server-tools"

const API = "/api/utilities/server"
type Config = {
  monitoring: boolean; targets: { name: string; host: string; port: number }[]; roots: string[];
  units: string[]; logs: { key: string; name: string }[]; healthUrls: string[]
}
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await checkResponse(await fetch(API + path, init))
  return response.json() as Promise<T>
}
function post<T>(path: string, body: unknown) {
  return request<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
}
function useServerData<T>(path: string | null, interval = 0) {
  const [revision, setRevision] = useState(0)
  const [state, setState] = useState<{ path: string; data?: T; error?: string } | null>(null)
  useEffect(() => {
    if (!path) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    async function load() {
      try {
        const data = await request<T>(path!, { signal: controller.signal, cache: "no-store" })
        if (!controller.signal.aborted) setState({ path: path!, data })
      } catch (e) {
        if (!controller.signal.aborted) setState({ path: path!, error: errorMessage(e) })
      } finally {
        if (interval && !controller.signal.aborted) timer = setTimeout(() => void load(), interval)
      }
    }
    void load()
    return () => { controller.abort(); if (timer) clearTimeout(timer) }
  }, [path, interval, revision])
  const current = state?.path === path ? state : null
  return { data: current?.data, error: current?.error, loading: !!path && !current, refresh: () => setRevision((n) => n + 1) }
}
function ErrorText({ error }: { error?: string }) {
  return error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null
}
function Select({ label, value, setValue, options }: {
  label: string; value: string; setValue: (v: string) => void; options: [string, string][]
}) {
  return <label className="block space-y-1 text-sm font-medium">{label}
    <select value={value} onChange={(e) => setValue(e.target.value)}
      className="block w-full max-w-md rounded-md border bg-background p-2 text-sm">
      {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
  </label>
}
function Refresh({ run }: { run: () => void }) {
  return <Button size="sm" variant="outline" onClick={run}><RefreshCw /> Refresh</Button>
}
type Snapshot = {
  time: number; cpu: number; cores: number;
  memory: { total: number; used: number; available: number; percent: number };
  swap: { total: number; used: number; percent: number };
  disk: { total: number; used: number; free: number; percent: number };
  diskIO: { read: number; write: number } | null; networkIO: { received: number; sent: number } | null;
}
type Sample = { cpu: number; memory: number; swap: number; disk: number; diskRate: number; networkRate: number }
function Graph({ values, max }: { values: number[]; max?: number }) {
  const ceiling = max ?? Math.max(1, ...values)
  const points = values.map((v, i) => (values.length < 2 ? 0 : i * 300 / (values.length - 1)) + "," + (64 - Math.min(1, v / ceiling) * 60)).join(" ")
  return <svg viewBox="0 0 300 68" className="h-16 w-full text-emerald-500" aria-hidden="true">
    <path d="M0 64 H300 M0 34 H300" fill="none" stroke="currentColor" opacity=".15" />
    <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
  </svg>
}
function Metric({ name, value, detail, points, max }: {
  name: string; value: string; detail: string; points: number[]; max?: number
}) {
  return <div className="space-y-2 rounded-xl border p-4">
    <h3 className="text-sm font-medium text-zinc-500">{name}</h3>
    <p className="text-2xl font-semibold tabular-nums">{value}</p>
    <p className="text-xs text-zinc-500">{detail}</p>
    <Graph values={points} max={max} />
  </div>
}
function SystemTool() {
  const { data, error, loading, refresh } = useServerData<Snapshot>("/system", 3000)
  const previous = useRef<Snapshot | null>(null)
  const [samples, setSamples] = useState<Sample[]>([])
  useEffect(() => {
    if (!data || previous.current?.time === data.time) return
    const prior = previous.current
    previous.current = data
    const seconds = prior ? data.time - prior.time : 0
    const rate = (a: number | undefined, b: number | undefined) => a !== undefined && b !== undefined ? counterRate(a, b, seconds) : 0
    const sample = { cpu: data.cpu, memory: data.memory.percent, swap: data.swap.percent, disk: data.disk.percent,
      diskRate: rate(data.diskIO?.read, prior?.diskIO?.read) + rate(data.diskIO?.write, prior?.diskIO?.write),
      networkRate: rate(data.networkIO?.received, prior?.networkIO?.received) + rate(data.networkIO?.sent, prior?.networkIO?.sent) }
    void Promise.resolve().then(() => setSamples((s) => [...s, sample].slice(-60)))
  }, [data])
  const last = samples[samples.length - 1]
  return <div className="space-y-4">
    <div className="flex items-center justify-between"><p className="text-sm text-zinc-500">Updates every 3 seconds while open.</p><Refresh run={refresh} /></div>
    {loading && <p>Loading metrics…</p>}<ErrorText error={error} />
    {data && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      <Metric name="CPU" value={data.cpu.toFixed(1) + "%"} detail={data.cores + " logical CPUs"} points={samples.map((s) => s.cpu)} max={100} />
      <Metric name="Memory" value={data.memory.percent + "%"} detail={formatBytes(data.memory.used) + " / " + formatBytes(data.memory.total)}
        points={samples.map((s) => s.memory)} max={100} />
      <Metric name="Swap" value={data.swap.total ? data.swap.percent + "%" : "Disabled"} detail={formatBytes(data.swap.used) + " / " + formatBytes(data.swap.total)}
        points={samples.map((s) => s.swap)} max={100} />
      <Metric name="Storage volume" value={data.disk.percent + "%"} detail={formatBytes(data.disk.free) + " free on RKHS storage volume"}
        points={samples.map((s) => s.disk)} max={100} />
      <Metric name="Disk I/O" value={formatBytes(last?.diskRate ?? 0) + "/s"} detail="Combined reads and writes across disks"
        points={samples.map((s) => s.diskRate)} />
      <Metric name="Network I/O" value={formatBytes(last?.networkRate ?? 0) + "/s"} detail="Combined received and sent traffic"
        points={samples.map((s) => s.networkRate)} />
    </div>}
  </div>
}
type ProcessRow = { pid: number; name: string; status: string; cpu: number; memory: number }
function ProcessTool() {
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState("cpu")
  const { data, error, loading, refresh } = useServerData<{ items: ProcessRow[]; total: number }>(
    "/processes?sort=" + sort + "&query=" + encodeURIComponent(query), 5000)
  return <div className="space-y-4">
    <div className="flex flex-wrap items-end gap-3">
      <label className="space-y-1 text-sm">Search name or PID<Input value={query} onChange={(e) => setQuery(e.target.value)} /></label>
      <Select label="Sort by" value={sort} setValue={setSort} options={[["cpu", "CPU"], ["memory", "Memory"], ["pid", "PID"]]} />
      <Refresh run={refresh} />
    </div>
    <p className="text-xs text-zinc-500">CPU is measured between samples and can exceed 100% on multiple cores. Up to 500 matches are shown.</p>
    {loading && <p>Loading processes…</p>}<ErrorText error={error} />
    {data && <div className="overflow-auto rounded-xl border"><table className="w-full text-left text-sm">
      <thead><tr className="border-b text-zinc-500">{["PID", "Name", "Status", "CPU", "Memory"].map((h) => <th key={h} className="p-3">{h}</th>)}</tr></thead>
      <tbody>{data.items.map((p) => <tr key={p.pid} className="border-b last:border-0">
        <td className="p-3 font-mono">{p.pid}</td><td className="p-3">{p.name}</td><td className="p-3">{p.status}</td>
        <td className="p-3 tabular-nums">{p.cpu}%</td><td className="p-3">{formatBytes(p.memory)}</td>
      </tr>)}</tbody>
    </table><p className="p-3 text-xs text-zinc-500">{data.items.length} of {data.total} processes</p></div>}
  </div>
}
type DiskResult = { bytes: number; entries: number; errors: number; partial: boolean; capacity: { total: number; used: number; free: number } | null; folders: { name: string; bytes: number }[]; files: { name: string; bytes: number }[] }
function DiskTool({ config }: { config?: Config }) {
  const [root, setRoot] = useState("0")
  const [scan, setScan] = useState<string | null>(null)
  const { data, error, loading, refresh } = useServerData<DiskResult>(scan)
  return <div className="space-y-4">
    <Select label="Configured root" value={root} setValue={(v) => { setRoot(v); setScan(null) }}
      options={(config?.roots ?? []).map((r, i) => [String(i), r])} />
    <Button disabled={!config?.roots.length || loading} onClick={() => {
      const path = "/disk?root=" + root
      if (scan === path) refresh(); else setScan(path)
    }}>{loading ? "Scanning…" : "Scan disk"}</Button>
    <p className="text-xs text-zinc-500">Scans are read-only and skip symbolic links. Large scans stop after 50,000 entries or two seconds.</p>
    <ErrorText error={error} />
    {data && <><p className="text-sm">{formatBytes(data.bytes)} scanned · {data.entries} entries · {data.errors} access errors
      {data.partial ? " · Partial scan" : ""}</p>
      {data.capacity && <p className="text-sm text-zinc-500">{formatBytes(data.capacity.free)} free of {formatBytes(data.capacity.total)} on this volume</p>}
      {([["Largest top-level folders", data.folders], ["Largest files", data.files]] as const).map(([title, rows]) =>
        <section key={title} className="space-y-2 rounded-xl border p-4"><h3 className="font-semibold">{title}</h3>
          {rows.length ? rows.map((r) => <div key={r.name} className="flex justify-between gap-3 border-b py-1 text-sm last:border-0">
            <span className="min-w-0 break-all">{r.name}</span><span className="shrink-0">{formatBytes(r.bytes)}</span>
          </div>) : <p className="text-sm text-zinc-500">No entries found.</p>}
        </section>)}</>}
  </div>
}

function NetworkTool({ config }: { config?: Config }) {
  const [target, setTarget] = useState("0")
  const [mode, setMode] = useState("dns")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const interfaces = useServerData<{ items: { name: string; up: boolean; addresses: { address: string; netmask: string | null }[] }[] }>("/interfaces", 15000)
  async function run() {
    setBusy(true); setError(""); setResult("")
    try {
      const data = await post<unknown>("/network", { target: Number(target), mode })
      setResult(JSON.stringify(data, null, 2))
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  return <div className="space-y-4">
    <Select label="Configured target" value={target} setValue={setTarget}
      options={(config?.targets ?? []).map((t, i) => [String(i), t.name])} />
    <Select label="Diagnostic" value={mode} setValue={setMode} options={[["dns", "DNS lookup"], ["tcp", "TCP connection"], ["ping", "Ping"]]} />
    <Button disabled={busy || !config?.targets.length} onClick={() => void run()}>{busy ? "Checking…" : "Run check"}</Button>
    <p className="text-xs text-zinc-500">Targets are configured on the backend. Ping requires the system ping command.</p>
    <ErrorText error={error} />{result && <pre className="overflow-auto rounded-xl border p-4 text-sm">{result}</pre>}
    <section className="space-y-2 rounded-xl border p-4">
      <div className="flex items-center justify-between"><h3 className="font-semibold">Server interfaces</h3><Refresh run={interfaces.refresh} /></div>
      {interfaces.loading && <p className="text-sm">Loading interfaces…</p>}<ErrorText error={interfaces.error} />
      {interfaces.data?.items.map((item) => <div key={item.name} className="border-t py-2 text-sm">
        <p className="font-medium">{item.name} · {item.up ? "Up" : "Down"}</p>
        {item.addresses.map((a) => <p key={a.address} className="break-all font-mono text-xs text-zinc-500">
          {a.address}{a.netmask ? " / " + a.netmask : ""}</p>)}
      </div>)}
    </section>
  </div>
}

type Service = { unit: string; available: boolean; active?: string; sub?: string; pid?: string; detail?: string }
function ServicesTool({ config }: { config?: Config }) {
  const [source, setSource] = useState("")
  const [live, setLive] = useState(false)
  const services = useServerData<{ items: Service[] }>("/services", 15000)
  const selected = source || config?.logs[0]?.key || ""
  const logs = useServerData<{ text: string }>(selected ? "/logs?source=" + encodeURIComponent(selected) : null, live ? 5000 : 0)
  return <div className="space-y-4">
    <div className="flex items-center justify-between"><h3 className="font-semibold">Service status</h3><Refresh run={services.refresh} /></div>
    {services.loading && <p>Loading services…</p>}<ErrorText error={services.error} />
    {services.data?.items.map((s) => <div key={s.unit} className="rounded-lg border p-3 text-sm">
      <p className="font-mono font-medium">{s.unit}</p>
      <p className="text-zinc-500">{[s.active, s.sub, s.pid ? "PID " + s.pid : "", s.detail].filter(Boolean).join(" · ") || "Unit unavailable"}</p>
    </div>)}
    <p className="text-xs text-zinc-500">Systemd units are read-only. For tmux deployments, configure log files to view output here.</p>
    <div className="space-y-3 rounded-xl border p-4"><h3 className="font-semibold">Log viewer</h3>
      <Select label="Configured source" value={selected} setValue={setSource} options={(config?.logs ?? []).map((s) => [s.key, s.name])} />
      {config && !config.logs.length && <p className="text-sm text-zinc-500">Configure a log file or systemd unit on the backend.</p>}
      <div className="flex flex-wrap gap-3"><Refresh run={logs.refresh} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} /> Live refresh</label></div>
      {logs.loading && <p>Loading logs…</p>}<ErrorText error={logs.error} />
      {logs.data && <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-950 p-3 text-xs text-zinc-100">{logs.data.text || "No log entries."}</pre>}
    </div>
  </div>
}

type HealthResult = { url: string; ok: boolean; status?: number; elapsedMs?: number; error?: string }
function HealthTool({ config }: { config?: Config }) {
  const [results, setResults] = useState<HealthResult[] | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [auto, setAuto] = useState(false)
  const inFlight = useRef(false)
  const run = useCallback(async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true); setError("")
    try { setResults((await post<{ items: HealthResult[] }>("/health", {})).items) }
    catch (e) { setError(errorMessage(e)) } finally { inFlight.current = false; setBusy(false) }
  }, [])
  useEffect(() => {
    if (!auto) return
    const timer = setInterval(() => { if (document.visibilityState === "visible") void run() }, 30000)
    return () => clearInterval(timer)
  }, [auto, run])
  return <div className="space-y-4">
    <Button disabled={busy || !config?.healthUrls.length} onClick={() => void run()}>{busy ? "Checking…" : "Run health checks"}</Button>
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={auto}
      disabled={!config?.healthUrls.length} onChange={(e) => setAuto(e.target.checked)} /> Check every 30 seconds while visible</label>
    <p className="text-xs text-zinc-500">Checks send GET requests to configured URLs. Redirects are reported without following them.</p>
    <ErrorText error={error} />
    {(results ?? (config?.healthUrls ?? []).map((url) => ({ url, ok: false } as HealthResult))).map((r) =>
      <div key={r.url} className="space-y-1 rounded-xl border p-4 text-sm">
        <p className="break-all font-mono">{r.url}</p>
        <p className={results ? r.ok ? "text-emerald-500" : "text-red-500" : "text-zinc-500"}>
          {!results ? "Not checked" : r.ok ? "Healthy" : "Unhealthy"}{r.status ? " · HTTP " + r.status : ""}{r.elapsedMs !== undefined ? " · " + r.elapsedMs + " ms" : ""}
        </p>{r.error && <p className="text-xs text-red-500">{r.error}</p>}
      </div>)}
  </div>
}

function ServerTool({ id, config }: { id: ServerToolId; config?: Config }) {
  if (id === "system") return <SystemTool />
  if (id === "processes") return <ProcessTool />
  if (id === "disk") return <DiskTool config={config} />
  if (id === "network") return <NetworkTool config={config} />
  if (id === "services") return <ServicesTool config={config} />
  return <HealthTool config={config} />
}

export default function ServerCollection({ group, selected, onSelect }: {
  group: ServerGroup; selected: ServerToolId; onSelect: (id: ServerToolId) => void
}) {
  const config = useServerData<Config>("/config")
  const tools = SERVER_TOOLS.filter((t) => t.group === group)
  return <div className="space-y-4">
    <Select label="Server tool" value={selected} setValue={(v) => onSelect(v as ServerToolId)}
      options={tools.map((t) => [t.id, t.name])} />
    <p className="text-sm text-zinc-500">{tools.find((t) => t.id === selected)?.description ?? SERVER_GROUPS[group].description}</p>
    {config.loading && <p className="text-sm text-zinc-500">Loading server configuration…</p>}
    <ErrorText error={config.error} />
    {config.data && !config.data.monitoring && (selected === "system" || selected === "processes") &&
      <p className="text-sm text-amber-500">Install the Server Tools Python requirements on the backend to enable monitoring.</p>}
    <ServerTool key={selected} id={selected} config={config.data} />
  </div>
}
