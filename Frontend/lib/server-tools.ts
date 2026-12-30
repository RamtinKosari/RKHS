export type ServerGroup = "monitor" | "diagnostics"
export const SERVER_GROUPS: Record<ServerGroup, { name: string; description: string }> = {
  monitor: { name: "System monitoring", description: "Inspect resources, processes and disk usage." },
  diagnostics: { name: "Server diagnostics", description: "Check connections, services, logs and health." },
}
export const SERVER_TOOLS = [
  { id: "system", name: "System monitor", group: "monitor", description: "View live CPU, memory, disk and network metrics." },
  { id: "processes", name: "Process viewer", group: "monitor", description: "Search and sort running processes by resource use." },
  { id: "disk", name: "Disk analyzer", group: "monitor", description: "Find large files and folders in configured roots." },
  { id: "network", name: "Network diagnostics", group: "diagnostics", description: "Run DNS, TCP and ping checks against configured targets." },
  { id: "services", name: "Services and logs", group: "diagnostics", description: "Inspect configured systemd services and log sources." },
  { id: "health", name: "Health checks", group: "diagnostics", description: "Check configured HTTP endpoints." },
] as const
export type ServerToolId = typeof SERVER_TOOLS[number]["id"]

export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes < 0) return "—"
  if (bytes < 1024) return Math.round(bytes) + " B"
  const units = ["KiB", "MiB", "GiB", "TiB", "PiB"]
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)) - 1, units.length - 1)
  return (bytes / 1024 ** (index + 1)).toFixed(1) + " " + units[index]
}
export function counterRate(current: number, previous: number, seconds: number) {
  return seconds > 0 && current >= previous ? (current - previous) / seconds : 0
}
