import type { NotificationSound } from "./notification-sound"
export type NewsCategory = "paper" | "technology"
export type TopicScope = NewsCategory | "all"
export type Feed = { id: number; name: string; url: string; kind: "rss" | "hf_papers" | "hf_models"; category: NewsCategory; default_venue: string; enabled: boolean; interval: number; last_fetch: number | null; last_success: number | null; error: string | null; total_count?: number; recent_count?: number }
export type Topic = { id: number; name: string; color: string; keywords: string[]; exclude: string[]; scope: TopicScope; description: string; venues: string[]; match_mode: "any" | "all"; enabled: boolean; alert: boolean; sound?: NotificationSound }
export type Collection = { id: number; name: string; count: number }
export type Highlight = { start: number; end: number; color: "yellow" | "green" | "blue" | "pink"; comment: string }
export type Article = { manual?: number; id: string; feed_id: number | null; source: string; title: string; url: string; summary: string; published: number; category: NewsCategory; image_url: string; venue: string; authors: string; date_inferred: boolean; date_only?: boolean; score: number | null; saved: boolean; favorite: boolean; read: boolean; cached: boolean; topic_ids: number[]; collection_ids: number[]; body?: string; note?: string; highlights?: Highlight[] }
export type NewsOverview = { feeds: Feed[]; topics: Topic[]; collections: Collection[]; venues: string[]; show_images: boolean; counts: { total: number; unread: number; saved: number; favorites: number; cached: number }; retention_days: number }
export type ArticlePage = { items: Article[]; total: number }
export function newsDate(stamp: number | null, dateOnly = false) {
  if (!stamp || !Number.isFinite(stamp)) return "Never"
  const date = new Date(stamp * 1000)
  if (Number.isNaN(date.getTime())) return "Unknown date"
  if (dateOnly) return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) + " · time unavailable"
  return date.toLocaleString(undefined, {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short",
  })
}

export type NewsRange = "week" | "today" | "7" | "30" | "90" | "all"
export function rangeStart(range: NewsRange): number | undefined {
  if (range === "all") return undefined
  const d = new Date()
  if (range === "today" || range === "week") {
    d.setHours(0, 0, 0, 0)
    if (range === "week") d.setDate(d.getDate() - (d.getDay() + 6) % 7)
  } else d.setTime(d.getTime() - Number(range) * 86400000)
  return d.getTime() / 1000
}

export function arxivPdf(url: string): string | undefined {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase()
    const match = host === "huggingface.co" ? u.pathname.match(/^\/papers\/(\d{4}\.\d{4,5})(?:v\d+)?$/) :
      (host === "arxiv.org" || host === "www.arxiv.org") ? u.pathname.match(/^\/(?:abs|pdf)\/(\d{4}\.\d{4,5}(?:v\d+)?|[a-zA-Z.-]+\/\d{7}(?:v\d+)?)(?:\.pdf)?$/) : null
    return match ? "https://arxiv.org/pdf/" + match[1] : undefined
  } catch { return undefined }
}
