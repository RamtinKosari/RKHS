export type Feed = { id: number; name: string; url: string; kind: "rss" | "hf_papers"; enabled: boolean; interval: number; last_fetch: number | null; last_success: number | null; error: string | null }
export type Topic = { id: number; name: string; color: string; keywords: string[]; exclude: string[]; enabled: boolean; alert: boolean }
export type Collection = { id: number; name: string; count: number }
export type Highlight = { start: number; end: number; color: "yellow" | "green" | "blue" | "pink"; comment: string }
export type Article = { id: string; feed_id: number | null; source: string; title: string; url: string; summary: string; published: number; score: number | null; saved: boolean; favorite: boolean; read: boolean; cached: boolean; topic_ids: number[]; collection_ids: number[]; body?: string; note?: string; highlights?: Highlight[] }
export type NewsOverview = { feeds: Feed[]; topics: Topic[]; collections: Collection[]; counts: { total: number; unread: number; saved: number; favorites: number; cached: number }; retention_days: number }
export type ArticlePage = { items: Article[]; total: number }
export const newsDate = (stamp: number | null) => stamp ? new Date(stamp * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "Never"
