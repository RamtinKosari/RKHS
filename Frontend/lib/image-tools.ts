import { apiUrl } from "@/lib/api"

export type Region = [number, number, number, number]
export type ImageFormat = "jpeg" | "png" | "webp" | "bmp" | "tiff"
export type ImageOperation = { type: string; [key: string]: unknown }
export type ImageInfo = {
  width: number; height: number; sourceWidth: number; sourceHeight: number
  sourceFormat: string; sourceBytes: number; metadata: Record<string, string>; palette: string[]; histogram: number[][]
}
export type ImageCapabilities = {
  available: boolean; rembg: boolean; models: Record<string, boolean>; maxMB: number; maxPixels: number
}
export const IMAGE_API = "/api/utilities/images"

export async function imageRequest(endpoint: "preview" | "export" | "batch", files: File[],
  operations: ImageOperation[], watermark: File | null, settings: Record<string, string> = {}, signal?: AbortSignal) {
  const form = new FormData()
  files.forEach((file) => form.append(endpoint === "batch" ? "files" : "file", file))
  if (watermark) form.append("watermark", watermark)
  form.set("operations", JSON.stringify(operations))
  Object.entries(settings).forEach(([key, value]) => form.set(key, value))
  const response = await fetch(apiUrl(`${IMAGE_API}/${endpoint}`, { absolute: true }), { method: "POST", body: form, signal })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error || `Image request failed (${response.status}).`)
  }
  return response
}

export function formatBytes(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
    : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`
}
