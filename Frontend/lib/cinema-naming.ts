/**
 * Client-side helpers that mirror the backend naming rules
 * (see `Backend/cinema.py` — `_season_info` / `_episode_number`).
 *
 * They are used by the series uploader so a picked folder or file is mapped
 * onto the right season / episode before anything is sent to the server.
 */

const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹"
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"

function normalizeDigits(text: string): string {
  let out = ""
  for (const ch of text) {
    const p = PERSIAN_DIGITS.indexOf(ch)
    if (p >= 0) {
      out += String(p)
      continue
    }
    const a = ARABIC_DIGITS.indexOf(ch)
    if (a >= 0) {
      out += String(a)
      continue
    }
    out += ch
  }
  return out
}

const VIDEO_EXTS = ["mp4", "mkv", "webm", "mov", "m4v", "avi"]

const SPECIAL_SEASON_NAMES = [
  "specials",
  "special",
  "extras",
  "extra",
  "bonus",
  "ova",
  "sp",
]

/** Strip a trailing video extension — and only a real one. */
export function stripMediaExt(name: string): string {
  const base = (name || "").split(/[\\/]/).pop() ?? ""
  const idx = base.lastIndexOf(".")
  if (idx > 0) {
    const ext = base.slice(idx + 1).toLowerCase()
    if (VIDEO_EXTS.includes(ext)) return base.slice(0, idx)
  }
  return base
}

/**
 * Season number of a folder name, or `null` when it is not a season.
 * Accepts `Season 1`, `Season_1`, `Season-1`, `Season1`, `S01`, `S_1`,
 * `Specials` (season 0).
 */
export function seasonNumberFromName(name: string): number | null {
  const norm = (name || "")
    .trim()
    .toLowerCase()
    .replace(/[_\-.]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (!norm) return null
  if (SPECIAL_SEASON_NAMES.includes(norm)) return 0
  const m = norm.match(
    /^(season|series|s|staffel|saison|temporada|stagione)\s*(\d{1,2})(?!\d)/
  )
  return m ? Number(m[2]) : null
}

/**
 * Episode number of a file name, or `null` when the name carries no number.
 * Handles `S01E02`, `1x02`, `E04`, `Episode 5`, `Part 3`, `Show - 07 - X.mkv`
 * and Persian / Arabic-Indic numerals. Resolution, codec and year tokens are
 * never mistaken for an episode number.
 */
export function episodeNumberFromName(name: string): number | null {
  const norm = normalizeDigits(stripMediaExt(name)).toLowerCase()
  if (!norm) return null

  let m = norm.match(/s\d{1,2}e(\d{1,3})(?!\d)/)
  if (m) return Number(m[1])

  m = norm.match(/(?:^|[^a-z0-9])(\d{1,2})x(\d{1,3})(?!\d)/)
  if (m) return Number(m[2])

  m = norm.match(
    /(?:^|[^a-z0-9])(?:episode|episod|epis|ep|eps|chapter|chap|part|pt|ch|e)\s*[._-]?\s*(\d{1,3})(?!\d)/
  )
  if (m) return Number(m[1])

  m = norm.match(/(?:^|[\s._\-–—(\[])(\d{1,3})(?!\d)(?![\s]*[pi])/)
  if (m) return Number(m[1])

  return null
}

/** Digit-aware comparison so `ep 2` sorts before `ep 10`. */
export function naturalCompare(a: string, b: string): number {
  const ax = (a || "").toLowerCase().split(/(\d+)/)
  const bx = (b || "").toLowerCase().split(/(\d+)/)
  for (let i = 0; i < Math.max(ax.length, bx.length); i++) {
    const l = ax[i] ?? ""
    const r = bx[i] ?? ""
    const ln = /^\d+$/.test(l)
    const rn = /^\d+$/.test(r)
    if (ln && rn) {
      const d = Number(l) - Number(r)
      if (d !== 0) return d
    } else if (l !== r) {
      return l < r ? -1 : 1
    }
  }
  return 0
}

export function isVideoFile(name: string): boolean {
  const ext = (name || "").split(".").pop()?.toLowerCase() ?? ""
  return VIDEO_EXTS.includes(ext)
}
