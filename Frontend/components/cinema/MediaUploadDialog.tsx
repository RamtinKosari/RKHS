"use client"

import { useCallback, useMemo, useRef, useState } from "react"
import {
  ChevronDown,
  ChevronUp,
  FolderPlus,
  Loader2,
  Plus,
  Trash2,
  Upload,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { apiUrl } from "@/lib/api"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  episodeNumberFromName,
  isVideoFile,
  naturalCompare,
  seasonNumberFromName,
} from "@/lib/cinema-naming"

interface EpisodeDraft {
  id: string
  file: File
  number: number
  title: string
}

interface SeasonDraft {
  id: string
  number: number
  episodes: EpisodeDraft[]
}

export interface MediaUploadDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Category folders that already exist in the library. */
  categories?: string[]
  /** Called with the new media id once everything is on disk. */
  onCreated?: (mediaId: string) => void
}

const CATEGORY_SUGGESTIONS = [
  "Series",
  "Movies",
  "Animations",
  "Documentaries",
  "Shorts",
]

function uid(): string {
  return Math.random().toString(36).slice(2, 10)
}

function formatSize(bytes: number): string {
  if (!bytes) return "0 B"
  const units = ["B", "KB", "MB", "GB", "TB"]
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`
}

function splitList(value: string): string[] {
  return value
    .split(/[,;\n]/)
    .map((v) => v.trim())
    .filter(Boolean)
}

/**
 * Give every episode of a season a stable number. Files whose name carries
 * a number keep it (``S01E03``, ``Episode 4``, ``1x02`` …); the rest are
 * numbered after the highest detected one, in natural file-name order.
 */
function assignNumbers(episodes: EpisodeDraft[]): EpisodeDraft[] {
  const sorted = [...episodes].sort((a, b) => {
    const da = episodeNumberFromName(a.file.name) ?? Number.MAX_SAFE_INTEGER
    const db = episodeNumberFromName(b.file.name) ?? Number.MAX_SAFE_INTEGER
    if (da !== db) return da - db
    return naturalCompare(a.file.name, b.file.name)
  })
  const used = new Set<number>()
  return sorted.map((ep) => {
    const detected = episodeNumberFromName(ep.file.name)
    let n = detected && detected > 0 && !used.has(detected) ? detected : 0
    if (!n) {
      n = 1
      while (used.has(n)) n += 1
    }
    used.add(n)
    return { ...ep, number: n }
  })
}

function uploadWithProgress(
  url: string,
  form: FormData,
  onProgress: (pct: number) => void
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open("POST", url)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      let data: Record<string, unknown> = {}
      try {
        data = JSON.parse(xhr.responseText)
      } catch {
        data = {}
      }
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        data,
      })
    }
    xhr.onerror = () => reject(new Error("Network error during upload"))
    xhr.onabort = () => reject(new Error("Upload cancelled"))
    xhr.send(form)
  })
}

export default function MediaUploadDialog({
  open,
  onOpenChange,
  categories = [],
  onCreated,
}: MediaUploadDialogProps) {
  const [mediaType, setMediaType] = useState<"movie" | "series">("movie")
  const [movieFile, setMovieFile] = useState<File | null>(null)
  const [title, setTitle] = useState("")
  const [category, setCategory] = useState("Movies")
  const [poster, setPoster] = useState<File | null>(null)
  const [synopsis, setSynopsis] = useState("")
  const [genres, setGenres] = useState("")
  const [rating, setRating] = useState("")
  const [cast, setCast] = useState("")
  const [creator, setCreator] = useState("")
  const [trailer, setTrailer] = useState("")
  const [seasons, setSeasons] = useState<SeasonDraft[]>([
    { id: uid(), number: 1, episodes: [] },
  ])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [progress, setProgress] = useState<{
    pct: number
    done: number
    total: number
    label: string
  } | null>(null)

  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({})
  const folderInputRef = useRef<HTMLInputElement | null>(null)

  const categoryOptions = useMemo(() => {
    const set = new Set<string>(categories)
    set.add("Series")
    set.add("Movies")
    return Array.from(set)
      .filter((name) => mediaType !== "movie" || !["series", "tv", "tvshows", "tv-shows"].includes(name.toLowerCase()))
      .sort()
  }, [categories, mediaType])

  const episodeCount = useMemo(
    () => seasons.reduce((sum, s) => sum + s.episodes.length, 0),
    [seasons]
  )

  const reset = useCallback(() => {
    setMediaType("movie")
    setMovieFile(null)
    setTitle("")
    setCategory("Movies")
    setPoster(null)
    setSynopsis("")
    setGenres("")
    setRating("")
    setCast("")
    setCreator("")
    setTrailer("")
    setSeasons([{ id: uid(), number: 1, episodes: [] }])
    setError(null)
    setProgress(null)
  }, [])

  const close = useCallback(() => {
    if (busy) return
    onOpenChange(false)
    window.setTimeout(reset, 200)
  }, [busy, onOpenChange, reset])

  const ensureSeason = useCallback(
    (number: number): SeasonDraft => {
      const existing = seasons.find((s) => s.number === number)
      if (existing) return existing
      const created: SeasonDraft = { id: uid(), number, episodes: [] }
      setSeasons((prev) =>
        [...prev, created].sort((a, b) => a.number - b.number)
      )
      return created
    },
    [seasons]
  )

  /** Add files to a season, honouring the number found in each file name. */
  const addFilesToSeason = useCallback(
    (seasonId: string, files: File[]) => {
      const videos = files.filter((f) => isVideoFile(f.name))
      if (!videos.length) return
      setSeasons((prev) =>
        prev.map((season) => {
          if (season.id !== seasonId) return season
          const merged = [
            ...season.episodes,
            ...videos.map((file) => ({
              id: uid(),
              file,
              number: 0,
              title: "",
            })),
          ]
          return { ...season, episodes: assignNumbers(merged) }
        })
      )
    },
    []
  )

  /** Handle a folder pick — the folder name may carry the season number. */
  const handleFolderPick = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files ?? [])
      e.target.value = ""
      if (!files.length) return
      const groups = new Map<number, File[]>()
      for (const file of files) {
        const rel = (file as File & { webkitRelativePath?: string })
          .webkitRelativePath
        const first = (rel || "").split("/")[0]
        const detected = first ? seasonNumberFromName(first) : null
        const target = detected === null ? null : detected
        const key = target ?? -1
        const list = groups.get(key) ?? []
        list.push(file)
        groups.set(key, list)
      }
      groups.forEach((list, key) => {
        if (key < 0) {
          const first = seasons[0]
          if (first) addFilesToSeason(first.id, list)
          return
        }
        const season = ensureSeason(key)
        addFilesToSeason(season.id, list)
      })
    },
    [addFilesToSeason, ensureSeason, seasons]
  )

  const addSeason = useCallback(() => {
    setSeasons((prev) => {
      const next = prev.reduce((max, s) => Math.max(max, s.number), 0) + 1
      return [...prev, { id: uid(), number: next, episodes: [] }].sort(
        (a, b) => a.number - b.number
      )
    })
  }, [])

  const removeSeason = useCallback((seasonId: string) => {
    setSeasons((prev) => prev.filter((s) => s.id !== seasonId))
  }, [])

  const removeEpisode = useCallback((seasonId: string, episodeId: string) => {
    setSeasons((prev) =>
      prev.map((season) =>
        season.id === seasonId
          ? {
              ...season,
              episodes: season.episodes.filter((e) => e.id !== episodeId),
            }
          : season
      )
    )
  }, [])

  const moveEpisode = useCallback(
    (seasonId: string, episodeId: string, direction: -1 | 1) => {
      setSeasons((prev) =>
        prev.map((season) => {
          if (season.id !== seasonId) return season
          const index = season.episodes.findIndex((e) => e.id === episodeId)
          const target = index + direction
          if (index < 0 || target < 0 || target >= season.episodes.length) {
            return season
          }
          const episodes = [...season.episodes]
          const a = episodes[index]
          const b = episodes[target]
          episodes[index] = { ...b, number: a.number }
          episodes[target] = { ...a, number: b.number }
          return { ...season, episodes }
        })
      )
    },
    []
  )

  const setEpisodeTitle = useCallback(
    (seasonId: string, episodeId: string, title: string) => {
      setSeasons((prev) =>
        prev.map((season) =>
          season.id === seasonId
            ? {
                ...season,
                episodes: season.episodes.map((e) =>
                  e.id === episodeId ? { ...e, title } : e
                ),
              }
            : season
        )
      )
    },
    []
  )

  const handleUpload = useCallback(async () => {
    if (!title.trim()) {
      setError("Enter a title")
      return
    }
    if (mediaType === "movie" && !movieFile) {
      setError("Choose a movie file")
      return
    }
    if (mediaType === "series" && !episodeCount) {
      setError("Add at least one episode file")
      return
    }
    setError(null)
    setBusy(true)

    if (mediaType === "movie" && movieFile) {
      try {
        const fd = new FormData()
        fd.set("title", title.trim())
        fd.set("category", category)
        fd.set("file", movieFile, movieFile.name)
        fd.set("metadata", JSON.stringify({
          synopsis: synopsis.trim(), genres: splitList(genres), rating: rating.trim(),
          cast: splitList(cast), creator: creator.trim(), trailer: trailer.trim(),
        }))
        if (poster) fd.set("poster", poster, poster.name)
        setProgress({ pct: 0, done: 0, total: 1, label: movieFile.name })
        const result = await uploadWithProgress(
          apiUrl("/api/cinema/movies", { absolute: true }), fd,
          (pct) => setProgress({ pct: pct * 100, done: 0, total: 1, label: movieFile.name })
        )
        if (!result.ok) {
          throw new Error(typeof result.data.error === "string" ? result.data.error : `Upload failed (${result.status})`)
        }
        onCreated?.(typeof result.data.mediaId === "string" ? result.data.mediaId : "")
        onOpenChange(false)
        window.setTimeout(reset, 200)
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed")
        setProgress(null)
      } finally {
        setBusy(false)
      }
      return
    }

    const total = episodeCount
    let done = 0
    let current = 0
    const update = (label: string) => {
      setProgress({
        pct: total ? ((done + current) / total) * 100 : 0,
        done,
        total,
        label,
      })
    }
    update("Creating series…")

    try {
      const fd = new FormData()
      fd.set("title", title.trim())
      fd.set("category", category)
      fd.set(
        "seasons",
        JSON.stringify(seasons.map((s) => ({ number: s.number })))
      )
      fd.set(
        "metadata",
        JSON.stringify({
          synopsis: synopsis.trim(),
          genres: splitList(genres),
          rating: rating.trim(),
          cast: splitList(cast),
          creator: creator.trim(),
          trailer: trailer.trim(),
        })
      )
      if (poster) fd.set("poster", poster, poster.name)

      const res = await fetch(apiUrl("/api/cinema/series", { absolute: true }), { method: "POST", body: fd })
      const created = (await res.json().catch(() => ({}))) as {
        path?: string
        mediaId?: string
        error?: string
      }
      if (!res.ok || !created.path) {
        throw new Error(created.error || `Could not create the series (${res.status})`)
      }

      for (const season of seasons) {
        for (const episode of season.episodes) {
          update(episode.file.name)
          const efd = new FormData()
          efd.set("path", created.path)
          efd.set("season", String(season.number))
          efd.set("number", String(episode.number))
          if (episode.title.trim()) efd.set("title", episode.title.trim())
          efd.set("file", episode.file, episode.file.name)
          const r = await uploadWithProgress(
            apiUrl("/api/cinema/series/episodes", { absolute: true }),
            efd,
            (pct) => {
              current = pct
              update(episode.file.name)
            }
          )
          if (!r.ok) {
            const message =
              typeof r.data?.error === "string" ? r.data.error : "Upload failed"
            throw new Error(`${episode.file.name}: ${message}`)
          }
          done += 1
          current = 0
          update(episode.file.name)
        }
      }

      update("Done")
      onCreated?.(created.mediaId ?? "")
      onOpenChange(false)
      window.setTimeout(reset, 200)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed")
      setProgress(null)
    } finally {
      setBusy(false)
    }
  }, [
    title,
    mediaType,
    movieFile,
    category,
    seasons,
    episodeCount,
    synopsis,
    genres,
    rating,
    cast,
    creator,
    trailer,
    poster,
    onCreated,
    onOpenChange,
    reset,
  ])

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (busy) return
        if (o) onOpenChange(true)
        else close()
      }}
    >
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add media</DialogTitle>
          <DialogDescription>
            Upload a movie or a series with its seasons and episodes.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex gap-2">
            {(["movie", "series"] as const).map((type) => (
              <Button key={type} type="button" disabled={busy}
                variant={mediaType === type ? "default" : "outline"}
                onClick={() => {
                  setMediaType(type)
                  setCategory(type === "movie" ? "Movies" : "Series")
                  setError(null)
                }}>
                {type === "movie" ? "Movie" : "Series"}
              </Button>
            ))}
          </div>
          {/* Basics */}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Title
              </span>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={mediaType === "movie" ? "Movie title" : "Series title"}
                disabled={busy}
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                Category
              </span>
              <Select
                value={category}
                onValueChange={setCategory}
                disabled={busy}
              >
                <SelectTrigger className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {(categoryOptions.length
                    ? categoryOptions
                    : CATEGORY_SUGGESTIONS
                  ).map((c) => (
                    <SelectItem key={c} value={c}>
                      {c}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </div>

          <label className="flex items-center gap-3 text-xs text-zinc-600 dark:text-zinc-300">
            <span className="font-medium">Poster</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="text-xs file:mr-2 file:rounded file:border-0 file:bg-zinc-100 file:px-2 file:py-1 file:text-xs dark:file:bg-zinc-800"
              onChange={(e) => setPoster(e.target.files?.[0] ?? null)}
              disabled={busy}
            />
            {poster && <span className="truncate">{poster.name}</span>}
          </label>

          {mediaType === "movie" && (
            <label className="block space-y-2 rounded-md border p-3 text-xs">
              <span className="font-medium">Movie file</span>
              <input type="file" accept="video/*,.mkv,.mp4,.webm,.mov,.m4v,.avi"
                disabled={busy} className="block w-full"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null
                  setMovieFile(file && isVideoFile(file.name) ? file : null)
                  if (file && !isVideoFile(file.name)) setError("Choose a supported video file")
                  else setError(null)
                  if (file && !title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ""))
                }} />
              {movieFile && <span className="text-zinc-500">{formatSize(movieFile.size)}</span>}
            </label>
          )}

          {/* Seasons */}
          {mediaType === "series" && <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
                Seasons &amp; episodes
              </p>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={addSeason}
                disabled={busy}
                className="gap-1"
              >
                <Plus className="w-3 h-3" />
                Add season
              </Button>
            </div>

            {seasons.map((season) => (
              <div
                key={season.id}
                className="rounded-md border border-zinc-200 dark:border-zinc-800"
              >
                <div className="flex items-center gap-2 border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
                  <span className="text-xs font-medium">
                    {season.number === 0 ? "Specials" : `Season ${season.number}`}
                  </span>
                  <span className="text-[10px] text-zinc-500">
                    {season.episodes.length} ep
                  </span>
                  <div className="ml-auto flex items-center gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      className="gap-1"
                      disabled={busy}
                      onClick={() => {
                        fileInputRefs.current[season.id]?.click()
                      }}
                    >
                      <Plus className="w-3 h-3" />
                      Files
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      className="gap-1"
                      disabled={busy}
                      onClick={() => {
                        folderInputRef.current?.click()
                      }}
                    >
                      <FolderPlus className="w-3 h-3" />
                      Folder
                    </Button>
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      disabled={busy}
                      onClick={() => removeSeason(season.id)}
                      aria-label="Remove season"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>

                <div className="space-y-1 p-2">
                  {season.episodes.length === 0 && (
                    <p className="px-2 py-3 text-[11px] text-zinc-500">
                      No episodes yet — add files or pick a season folder.
                    </p>
                  )}
                  {season.episodes.map((episode, index) => (
                    <div
                      key={episode.id}
                      className="flex items-center gap-2 rounded px-2 py-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                    >
                      <span className="w-6 shrink-0 text-center text-[10px] tabular-nums text-zinc-500">
                        {String(episode.number).padStart(2, "0")}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs">
                        {episode.file.name}
                        <span className="ml-1 text-[10px] text-zinc-500">
                          {formatSize(episode.file.size)}
                        </span>
                      </span>
                      <Input
                        value={episode.title}
                        onChange={(e) =>
                          setEpisodeTitle(season.id, episode.id, e.target.value)
                        }
                        placeholder="Episode title (optional)"
                        className="h-7 max-w-[180px] text-xs"
                        disabled={busy}
                      />
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy || index === 0}
                        onClick={() => moveEpisode(season.id, episode.id, -1)}
                        aria-label="Move up"
                      >
                        <ChevronUp className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy || index === season.episodes.length - 1}
                        onClick={() => moveEpisode(season.id, episode.id, 1)}
                        aria-label="Move down"
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => removeEpisode(season.id, episode.id)}
                        aria-label="Remove episode"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>

                <input
                  ref={(el) => {
                    fileInputRefs.current[season.id] = el
                  }}
                  type="file"
                  multiple
                  accept="video/*,.mkv,.mp4,.webm,.mov,.m4v,.avi"
                  className="hidden"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? [])
                    e.target.value = ""
                    addFilesToSeason(season.id, files)
                  }}
                />
              </div>
            ))}

            <input
              ref={folderInputRef}
              type="file"
              multiple
              className="hidden"
              {...({
                webkitdirectory: "",
                directory: "",
              } as unknown as React.InputHTMLAttributes<HTMLInputElement>)}
              onChange={handleFolderPick}
            />
          </div>}

          {/* Details */}
          <details className="rounded-md border border-zinc-200 dark:border-zinc-800">
            <summary className="cursor-pointer px-3 py-2 text-xs font-medium">
              Details (optional)
            </summary>
            <div className="space-y-2 border-t border-zinc-200 p-3 dark:border-zinc-800">
              <textarea
                value={synopsis}
                onChange={(e) => setSynopsis(e.target.value)}
                placeholder="Synopsis"
                rows={3}
                className="w-full rounded-md border border-input bg-transparent px-2 py-1.5 text-xs outline-none focus-visible:border-ring"
                disabled={busy}
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  value={genres}
                  onChange={(e) => setGenres(e.target.value)}
                  placeholder="Genres (comma separated)"
                  className="text-xs"
                  disabled={busy}
                />
                <Input
                  value={rating}
                  onChange={(e) => setRating(e.target.value)}
                  placeholder="Rating (0–10)"
                  className="text-xs"
                  disabled={busy}
                />
                <Input
                  value={cast}
                  onChange={(e) => setCast(e.target.value)}
                  placeholder="Cast (comma separated)"
                  className="text-xs"
                  disabled={busy}
                />
                <Input
                  value={creator}
                  onChange={(e) => setCreator(e.target.value)}
                  placeholder="Creator / director"
                  className="text-xs"
                  disabled={busy}
                />
                <Input
                  value={trailer}
                  onChange={(e) => setTrailer(e.target.value)}
                  placeholder="Trailer URL"
                  className="text-xs"
                  disabled={busy}
                />
              </div>
            </div>
          </details>

          {error && (
            <p className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-900/30 dark:text-rose-200">
              {error}
            </p>
          )}

          {progress && (
            <div className="space-y-1">
              <Progress value={progress.pct} />
              <p className="flex items-center justify-between text-[11px] text-zinc-500">
                <span className="truncate">{progress.label}</span>
                <span>
                  {progress.done}/{progress.total} · {Math.round(progress.pct)}%
                </span>
              </p>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={handleUpload} disabled={busy} className="gap-1.5">
            {busy ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                Uploading…
              </>
            ) : (
              <>
                <Upload className="w-3.5 h-3.5" />
                {mediaType === "movie" ? "Upload movie" : "Upload series"}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
