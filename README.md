# RKHS Home Server
<p align="center">
  <img src="Assets/1.png" alt="RKHS Local Storage & File Manager" />
  <img src="Assets/3.png" alt="RKHS Local Audio Player" />
</p>

A lightweight full-stack personal home server. Run it on an Ubuntu box on your
local network and manage it from any laptop, phone, or tablet connected to the
same Wi-Fi or Ethernet network — with dedicated tabs for file storage, music
streaming, and a Netflix-style personal cinema.

## Tabs

- **Storage** — a full file manager over the `uploads/` folder
- **Music** — stream your music library from `uploads/Musics/` to any device
- **Cinema** — self-hosted movie / series streaming + personal metadata
  (see [Personal Cinema](#personal-cinema))

## Quick Start

### 1. Start the Backend

```bash
cd Backend
python3 app.py
```

The backend runs on `http://0.0.0.0:5000`.

### 2. Start the Frontend

```bash
cd Frontend
npm install
npm run dev -- -H 0.0.0.0 -p 3000
```

The frontend runs on `http://0.0.0.0:3000`.

### 3. Access from Other Devices

Find your server IP:

```bash
ip a
```

Then open the frontend in a browser from any device on the same network:

```
http://<SERVER_IP>:3000
```

## Demo
https://github.com/user-attachments/assets/62401ad1-0de1-4a1b-9dd7-237d0a436469

## Project Structure

```
.
├── Backend/            # Python Flask API + local filesystem storage
│   ├── app.py          # Core API: files, uploads, folders, passwords
│   ├── cinema.py       # Personal Cinema module (scanner + streaming)
│   └── uploads/        # Your actual media & documents live here
└── Frontend/           # Next.js web interface
    └── components/     # Per-tab UI (file-manager, music player, cinema)
```

## Features

### Core

- Local network access from any device
- Upload, download, delete, and browse files
- Multi-file upload
- Folder support: create, rename, delete, and navigate directories
- Optional password protection for folders
- Search and filter files and folders
- PDF and image previews
- Live storage analytics dashboard
- Shared text scratchpad

### Music tab

- Scans `uploads/Musics/` (including subfolders) into a playlist
- Play / pause / seek with a visual audio bar visualization
- Shuffle and repeat modes (off / repeat all / repeat one)
- Volume control and mute
- Favorites and recently-played tracking (stored per device)

### Cinema tab

- **Personal Cinema** — a Netflix-style tab that scans your video library,
  tracks watch progress, and supports a rich personal metadata layer
  (see below)

## Personal Cinema

The Cinema tab turns `uploads/Videos/Cinema/` into a self-hosted streaming
+ media-management experience. Drop folders of movies, series, animations,
documentaries, or shorts in and the scanner picks them up on the next page
load — no database required, metadata lives next to the files.

`Videos/Cinema/` is the **only** root the scanner walks. All categories
(Movies, Series, Documentaries, …) are subfolders of it. The scanner also
treats the root name `Cinema` itself as a movie bucket, so a flat folder of
loose `.mkv` files dropped straight into `Videos/Cinema/` shows up as
"Movies" automatically.

### Folder layout

```
uploads/Videos/Cinema/
├── Movies/
│   └── Oppenheimer (2023)/
│       ├── Oppenheimer.mp4
│       ├── Oppenheimer.en.srt
│       ├── Oppenheimer.fa.srt
│       ├── poster.jpg
│       ├── backdrop.jpg
│       ├── synopsis.txt          # optional
│       ├── genres.txt            # optional, comma-separated
│       ├── rating.txt            # optional, 0–10
│       ├── runtime.txt           # optional, minutes
│       ├── cast.txt              # optional, comma-separated
│       ├── director.txt          # optional
│       └── trailer.txt           # optional URL
├── Series/
│   └── Breaking Bad/
│       ├── poster.jpg
│       ├── Season 1/
│       │   ├── S01E01.mkv
│       │   ├── S01E01.en.srt
│       │   └── S01E01.fa.srt
│       └── Season 2/
├── Animations/
├── Documentaries/
└── Shorts/
```

Loose files directly under a category folder are also accepted — each becomes
its own item. Loose files under the `Cinema` root are auto-grouped into the
"Movies" category. The title parser handles both `Oppenheimer (2023)` style
names and Plex-style filenames like
`Pacific.Rim.2013.1080p.BluRay.10bit.8CH.x265.mkv` (year is detected
wherever it appears in the string).

### Optional metadata files

| File             | Purpose                                                |
|------------------|--------------------------------------------------------|
| `poster.jpg`     | Cover image (also `folder.*`, `cover.*`)               |
| `backdrop.jpg`   | Hero / fanart (also `fanart.*`, `banner.*`)            |
| `synopsis.txt`   | Plot summary shown in the detail modal                 |
| `genres.txt`     | Comma-separated list (e.g. `Drama, History, Thriller`) |
| `rating.txt`     | Community rating, 0–10                                 |
| `runtime.txt`    | Runtime in minutes                                     |
| `cast.txt`       | Comma-separated cast list                              |
| `director.txt`   | Director (or `creator.txt` for series)                 |
| `trailer.txt`    | URL to a trailer                                       |

You can also upload posters / backdrops from the UI: open a media item, scroll
to the **Artwork** section, and drop in a JPEG / PNG / WebP. The file is
saved as `poster.<ext>` or `backdrop.<ext>` next to your media.

### Subtitles

Drop any `.srt` or `.vtt` next to the video using the convention
`<video>.<lang>.srt` (e.g. `Oppenheimer.fa.srt`). The player converts SRT
to VTT on the fly and exposes an "English / Persian / … / Off" track menu.
Supported codes include `en`, `fa`, `es`, `fr`, `de`, `it`, `ja`, `ko`,
`zh`, `ar`, `ru`, `pt`, `tr` plus their three-letter variants.

### About MKV and HEVC

The scanner probes every video with `ffprobe` at scan time and decides
how to serve it:

| Source | What happens | CPU / quality | Storage |
|--------|--------------|---------------|---------|
| MP4/MOV/WebM + H.264/AV1/VP9 + AAC/MP3/Opus | Served directly over HTTP Range | Zero CPU, original quality | None |
| MKV/AVI + H.264 + decodable audio | Stream-copy remux to fragmented MP4 (`ffmpeg -c:v copy -c:a copy`) | Near-zero CPU, original quality | One transient fMP4 in `.cache/cinema/`, LRU-evicted |
| MKV/MP4 + HEVC (x265) | Stream-copy remux to HEVC-in-MP4 | Near-zero CPU, original quality | Same managed cache |
| VC-1, MPEG-2, DTS/TrueHD audio, etc. | Full H.264/AAC HLS transcode | High CPU, re-encoded | Transient HLS window in `.cache/cinema/`, LRU-evicted |

The key change: **the backend no longer confuses container (MKV) with
codec (H.264 vs HEVC)**. An MKV that contains H.264 + AAC is remuxed,
not re-encoded, so a 2 GB movie starts in seconds instead of hours and
never creates a permanent duplicate next to the source.

All remux / transcode outputs live under `uploads/.cache/cinema/` and
are keyed by source path + mtime + size. The cache is LRU-evicted with a
50 GB default cap; old or unused entries are reclaimed automatically, so
disk usage stays bounded. You can safely delete the whole `.cache/cinema/`
folder at any time — it will be rebuilt on demand.

HEVC-in-MP4 playback depends on the browser: modern Chrome (147+) and
Safari can decode it; Firefox usually cannot unless hardware decode is
available. If the browser fails to play a remuxed HEVC file, the player
offers a **Download file** fallback so you can open it in VLC, IINA, or
MPV. You can also force a full H.264 transcode via the legacy
`POST /api/cinema/transcode/<id>?file=...&force=1` endpoint.

### One-click MKV → MP4 conversion

For files where remuxing still isn't enough (10-bit HEVC, weird audio,
or you simply want zero CPU on every playback), open the media in the
detail modal and click **Convert** in the **Compatibility** section.

The backend picks the fastest viable path:

| Source | Mode | Speed |
|--------|------|-------|
| H.264 / VP9 / AV1 + AAC / MP3 / Opus | Stream-copy remux (`-c copy`) | Near-instant (just repacks the container) |
| 10-bit HEVC / unsupported video | Hardware H.264 (`h264_nvenc` / `h264_vaapi` / `h264_qsv` / `h264_videotoolbox`) | Real-time or faster |
| No GPU available | `libx264 -preset veryfast` software | A few minutes for a 2 h movie |

The output is written next to the source as `<basename>.mp4` (e.g.
`Pacific.Rim.2013.mkv` → `Pacific.Rim.2013.mp4`). It is **persistent**,
not part of the LRU cache, so the player serves it directly over Range
on every subsequent play. The scanner automatically picks the MP4 over
the MKV when both exist (and keeps the media id stable so ratings and
progress carry over).

Use the trash icon next to a finished conversion to remove the MP4
without touching the original.

Use `GET /api/cinema/health` to verify that `ffmpeg` and `ffprobe` are
available.

### What you can do in the UI

- **Library, Continue Watching, Watchlist, Watching, Completed, Favorites**
  sections, each with their own counter
- **Grid / list** view toggle, full-text search, and a sort selector
  (recently watched, title, year, your rating, runtime, recently added)
- **Type & folder chips** so you can scope to Movies / Series / Animation
  / Docs / Shorts or a specific category
- **Detail modal** with backdrop hero, poster, synopsis, cast, director,
  genres, runtime, files / seasons list, and an inline player
- **Watch status** (`Plan / Watching / Completed / Dropped`), **favorite**,
  **rewatch count**, personal **0–10 rating**, **review** and **notes**
  textareas, **tags** and **mood tags** chips, and **add-to-collection**
  dropdown
- **Custom collections** with their own sidebar — create, rename, delete,
  and add/remove items from any view
- **Statistics** panel with totals, hours watched, current streak, monthly
  activity chart, most-watched genres, and your top-rated list
- **Resume** from where you left off (>5 % and <95 % watched), debounced
  progress saves every 5 seconds, and an auto-advance to the next episode
  for series
- **Export** your ratings / notes / progress as JSON, CSV, or Markdown
- **Offline-friendly**: the library, state, collections, and view mode
  are cached in `localStorage` so the UI keeps working when the server
  is unreachable
- **Keyboard shortcuts** inside the player: `Space/K` play-pause,
  `←/→` or `J/L` skip 10 s, `F` fullscreen, `M` mute, `P` picture-in-picture,
  `N` next episode

### Where state lives

- Server-side authoritative state:
  `Backend/uploads/.cinema_state.json` (ratings, notes, status, progress,
  per-episode progress, etc.) — synced across devices.
- Client-side: `localStorage` keys prefixed with `rkhs-cinema-` for
  collections, view mode, and offline library/state caches.

### API endpoints (under `/api/cinema/`)

| Method | Path                              | Purpose                                      |
|--------|-----------------------------------|----------------------------------------------|
| GET    | `/library`                        | All media + their current state              |
| GET    | `/media/<id>`                     | Single media detail + state                  |
| GET    | `/play/<id>?file=…`               | Resolve direct / remux / HLS playback URL    |
| GET    | `/stream/<id>?file=…`             | Range-aware video stream of the source file  |
| GET    | `/remux/<id>/<hash>?file=…`       | Range-aware stream of a cached remuxed fMP4  |
| GET    | `/stream/<id>?file=…&format=hls`  | Returns HLS playlist URL for live transcoding (legacy) |
| GET    | `/hls/<id>?file=…&path=…`         | Serve the live HLS playlist / segments       |
| GET    | `/subtitle/<id>?file=…&name=…`    | SRT→VTT subtitle stream                      |
| GET    | `/art/<id>?kind=poster\|backdrop&name=…` | Artwork                                |
| POST   | `/art/<id>` (multipart, `kind`, `file`) | Upload poster/backdrop image            |
| DELETE | `/art/<id>?kind=poster\|backdrop` | Remove poster/backdrop                       |
| GET    | `/state`                          | All user state                               |
| GET    | `/state/<id>`                     | Single state entry                           |
| POST   | `/state/<id>`                     | Upsert state fields                          |
| DELETE | `/state/<id>`                     | Clear state for a media                      |
| GET    | `/export?format=json\|csv\|md`    | Download metadata export                     |
| GET    | `/roots`                          | Active scan roots                            |
| GET    | `/health`                         | `ffmpeg` / `ffprobe` availability            |
| GET    | `/transcode/<id>?file=…`          | Current transcode status + HLS progress      |
| POST   | `/transcode/<id>?file=…&force=1`  | Start a transcode (returns ready / queued)   |
| GET    | `/convert/<id>?file=…`            | Current MKV→MP4 job status + mode / size     |
| POST   | `/convert/<id>?file=…&force=1`    | Kick off a persistent MKV→MP4 conversion     |
| DELETE | `/convert/<id>?file=…`            | Remove the converted sibling MP4              |
| DELETE | `/convert/<id>?file=…&cancel=1`   | Cancel an in-flight job + remove partial out  |

## Notes

- This project is intended for **trusted local networks**.
- For public internet deployment, add authentication, HTTPS, firewall rules, and a reverse proxy.

## License

MIT License — Copyright (c) 2026 Ramtin Kosari.
