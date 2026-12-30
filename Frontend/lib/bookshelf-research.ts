export type HighlightColor = "yellow" | "green" | "blue" | "pink"
export interface HighlightRect { x: number; y: number; width: number; height: number }
export interface PdfSelection { page: number; quote: string; rects: HighlightRect[] }
export interface PdfAnnotation extends PdfSelection {
  id: string
  comment: string
  color: HighlightColor
  createdAt: number
}
export interface ResearchReview {
  citation: string
  summary: string
  findings: string
  limitations: string
  questions: string
}
export interface TranslationInfo {
  available: boolean
  languages: { code: string; name: string }[]
  pairs: { source: string; target: string }[]
  indirectPairs?: { source: string; target: string; via: string[] }[]
  error?: string
}
export const EMPTY_REVIEW: ResearchReview = {
  citation: "", summary: "", findings: "", limitations: "", questions: "",
}
export const HIGHLIGHT_COLORS: Record<HighlightColor, string> = {
  yellow: "rgba(250, 204, 21, .42)", green: "rgba(74, 222, 128, .38)",
  blue: "rgba(56, 189, 248, .38)", pink: "rgba(244, 114, 182, .4)",
}

export async function researchRequest<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const response = await fetch(`/api/bookshelf/${path}`, {
    method, cache: "no-store",
    ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`)
  return data as T
}

export interface AnnotationHistory {
  canUndo: boolean
  canRedo: boolean
}
