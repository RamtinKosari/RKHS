/** Format the backend's binary megabyte values for storage displays. */
export function formatStorageSize(megabytes: number): { value: string; unit: string } {
  const units = ["MB", "GB", "TB", "PB"]
  let value = Number.isFinite(megabytes) ? Math.max(0, megabytes) : 0
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index++
  }
  return { value: String(Number(value.toFixed(2))), unit: units[index] }
}
