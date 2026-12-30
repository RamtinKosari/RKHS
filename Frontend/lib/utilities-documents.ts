import { apiUrl } from "@/lib/api"

export interface DocumentCapabilities {
  pdf: boolean
  ocr: boolean
  pdfOcr: boolean
  languages: string[]
  maxMB: number
  maxPages: number
  ocrPages: number
}

export const DOCUMENT_API = "/api/utilities/documents"

export async function checkResponse(response: Response) {
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error || `Request failed (${response.status})`)
  }
  return response
}

export async function uploadDocuments(path: string, files: File[], fields: Record<string, string> = {}) {
  const form = new FormData()
  files.forEach((file) => form.append("files", file))
  Object.entries(fields).forEach(([key, value]) => form.set(key, value))
  return checkResponse(await fetch(apiUrl(`${DOCUMENT_API}/${path}`, { absolute: true }), { method: "POST", body: form }))
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function downloadText(text: string, name: string, type = "text/plain") {
  downloadBlob(new Blob([text], { type: `${type};charset=utf-8` }), name)
}

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong."
}
