"use client"

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react"
import { Check, Copy, Download, File, FileText, Image as ImageIcon, Maximize2, LockKeyhole, LogOut, MessageCircle, MoreHorizontal, Paperclip, PanelLeftClose, PanelLeftOpen, Pencil, Plus, Reply, Search, Send, Smile, Trash2, UserRound, X, Languages } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ScrollArea } from "@/components/ui/scroll-area"
import { chatTextDirection } from "@/lib/chat-text-direction"
import { ResizablePanelGroup, ResizablePanel, ResizableHandle } from "@/components/ui/resizable"
import type { PanelImperativeHandle } from "react-resizable-panels"
import { GroupAvatar, GroupProfile } from "./ChatGroupProfile"
import { cn } from "@/lib/utils"
import ChatTranslation from "./ChatTranslation"
import ChatMarkdown from "./ChatMarkdown"
import { analyzeVoice, LiveDictation, PendingVoice, SpeechTranscript, VoicePlayer, VoiceRecorder, type VoiceInfo } from "./ChatVoice"
import { createCrypto, decryptFile, decryptMessage, encryptFile, encryptText, newFileId, unlockCrypto, derivePassword, type FileSecret, type Keyring } from "@/lib/chat-crypto"
import { CHAT_STORAGE, PUBLIC_ROOM, REACTIONS, ChatRequestError, chatFile, chatRequest, chatSize, type ChatAttachment, type ChatMessage, type ChatRoom, type SavedRoom } from "@/lib/chat"

type Saved = { identity?: string; name?: string; rooms?: SavedRoom[] }
type Dialog = "create" | "join" | "name" | "info" | "password" | "clear" | "unlock" | "upgrade" | null
const roomPath = (id: string) => `/rooms/${encodeURIComponent(id)}`

function Modal({ title, children, close, wide = false }: { title: string; children: ReactNode; close: () => void; wide?: boolean }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close() }
    window.addEventListener("keydown", key); return () => window.removeEventListener("keydown", key)
  }, [close])
  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
    <section role="dialog" aria-modal="true" aria-label={title} className={cn("max-h-[90dvh] w-full space-y-4 overflow-y-auto rounded-2xl border bg-background p-5 shadow-xl", wide ? "max-w-5xl" : "max-w-md")}>
      <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">{title}</h2>
        <Button size="icon-sm" variant="ghost" aria-label="Close dialog" onClick={close}><X /></Button></div>
      {children}
    </section>
  </div>
}

function Attachment({ item, room, token, ring, ensureIdentity }: {
  item: ChatAttachment; room: string; token?: string; ring?: Keyring; ensureIdentity: () => Promise<string>
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState("")
  const [open, setOpen] = useState(false)
  const [error, setError] = useState("")
  const [downloading, setDownloading] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [markdownText, setMarkdownText] = useState<string | null>(null)
  const [seek, setSeek] = useState<{ time: number } | null>(null)
  const audioRef = useRef<HTMLAudioElement>(null)
  const itemRef = useRef(item)
  useEffect(() => { itemRef.current = item }, [item])
  useEffect(() => {
    if (seek && audioRef.current) {
      audioRef.current.currentTime = seek.time
      void audioRef.current.play().catch(() => {})
    }
  }, [seek, url])
  const image = item.mime.startsWith("image/")
  const markdown = /\.(md|markdown|mdown)$/i.test(item.name) || item.mime === "text/markdown"
  const media = image || markdown || item.mime.startsWith("video/") || item.mime.startsWith("audio/")
  useEffect(() => {
    if (!image || !ref.current || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) { setOpen(true); observer.disconnect() }
    }, { rootMargin: "100px" })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [image])
  useEffect(() => {
    if (!media || !open || !ref.current) return
    const controller = new AbortController()
    let objectUrl = ""
    chatFile(room, item.id, token, true, controller.signal).then((blob) => itemRef.current.secret && ring ? decryptFile(room, ring, itemRef.current, blob) : blob).then((blob) => {
      if (markdown) {
        if (blob.size > 1024 * 1024) throw new Error("Markdown preview is limited to 1 MB.")
        return blob.text().then((text) => { if (!controller.signal.aborted) setMarkdownText(text) })
      }
      if (!controller.signal.aborted) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl) }
    }).catch((e) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Preview unavailable.") })
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); setUrl(""); setMarkdownText(null) }
  }, [room, item.id, item.secret?.keyId, item.secret?.fileId, item.mime, token, media, markdown, open, ring])
  async function download() {
    setDownloading(true); setError("")
    try {
      const raw = await chatFile(room, item.id, token)
      const blob = item.secret && ring ? await decryptFile(room, ring, item, raw) : raw
      const href = URL.createObjectURL(blob), a = document.createElement("a")
      a.href = href; a.download = item.name; a.click(); window.setTimeout(() => URL.revokeObjectURL(href), 1000)
    } catch (e) { setError(e instanceof Error ? e.message : "Download failed.") } finally { setDownloading(false) }
  }
  return <div ref={ref} className="space-y-2 rounded-xl border bg-background/50 p-2.5">
    <div className="flex items-center gap-2">
      {markdown ? <FileText className="size-4 shrink-0 text-muted-foreground" /> : image ? <ImageIcon className="size-4 shrink-0 text-muted-foreground" /> : <File className="size-4 shrink-0 text-muted-foreground" />}
      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{item.name}</p><p className="text-xs text-muted-foreground">{chatSize(item.size)}</p></div>
      {media && <Button variant="ghost" size="sm" onClick={() => setOpen(!open)}>{open ? "Hide" : "Preview"}</Button>}
      <Button variant="ghost" size="icon-sm" aria-label={`Download ${item.name}`} disabled={downloading} onClick={() => void download()}><Download /></Button>
    </div>
    {open && !url && markdownText === null && !error && <p className="text-xs text-muted-foreground">Loading preview…</p>}
    {/* Authenticated media is loaded as a local blob after the user requests it. */}
    {markdownText !== null && <div className="max-h-96 overflow-auto rounded-lg bg-background p-3"><ChatMarkdown text={markdownText} /></div>}
    {url && image && <button type="button" onClick={() => setExpanded(true)} aria-label={`Expand ${item.name}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={item.name} className="max-h-80 max-w-full rounded-lg object-contain" /></button>}
    {url && item.kind !== "voice" && item.mime.startsWith("video/") && <video src={url} controls className="max-h-80 max-w-full rounded-lg" />}
    {url && item.kind === "voice" && <VoicePlayer src={url} waveform={item.waveform} duration={item.duration} seekTo={seek} />}
    {url && item.kind !== "voice" && item.mime.startsWith("audio/") && <audio ref={audioRef} src={url} controls className="max-w-full" />}
    {!ring && (item.mime.startsWith("audio/") || item.mime.startsWith("video/")) && <SpeechTranscript
      ensureIdentity={ensureIdentity} load={() => chatFile(room, item.id, token)} onSeek={(time) => {
        setOpen(true); setSeek({ time })
        if (audioRef.current) { audioRef.current.currentTime = time; void audioRef.current.play().catch(() => {}) }
      }} />}
    {ring && (item.kind === "voice" || item.mime.startsWith("audio/")) && <p className="text-xs text-muted-foreground">Server transcription is disabled for encrypted audio.</p>}
    {url && item.kind !== "voice" && (image || item.mime.startsWith("video/")) && <Button size="sm" variant="ghost" onClick={() => setExpanded(true)}><Maximize2 /> Expand preview</Button>}
    {expanded && url && <Modal title={item.name} close={() => setExpanded(false)} wide>
      <div className="flex items-center justify-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {image ? <img src={url} alt={item.name} className="max-h-[70vh] max-w-full object-contain" /> :
          <video src={url} controls autoPlay className="max-h-[70vh] max-w-full" />}
      </div>
    </Modal>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>
}

function Avatar({ name, src }: { name: string; src?: string | null }) {
  const [failed, setFailed] = useState(false)
  return <div className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-sm font-semibold text-muted-foreground">
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {src && !failed ? <img src={src} alt="" className="size-full object-cover" onError={() => setFailed(true)} /> : name.slice(0, 1).toUpperCase()}
  </div>
}

function MessageCard({ message: m, room, token, ring, ensureIdentity, onReply, onEdit, onDelete, onReact }: {
  message: ChatMessage; room: string; token?: string; ring?: Keyring; ensureIdentity: () => Promise<string>; onReply: (m: ChatMessage) => void
  onEdit: (m: ChatMessage) => void; onDelete: (m: ChatMessage) => void; onReact: (m: ChatMessage, emoji: string) => void
}) {
  const [menu, setMenu] = useState<"actions" | "reactions" | null>(null)
  const [translate, setTranslate] = useState(false)
  const date = new Date(m.createdAt)
  const codeOnly = /^\s*(`{3,}|~{3,})[^\n]*\n[\s\S]*\n\1\s*$/.test(m.body) && !m.reply && !m.attachments.length
  return <article className={cn("group flex min-w-0 gap-2.5 animate-in slide-in-from-bottom-1 duration-150 motion-reduce:animate-none", m.mine && "flex-row-reverse")}>
    <Avatar key={m.avatar || m.author} name={m.author} src={m.avatar} />
    <div className={cn("min-w-0 max-w-[min(88%,46rem)] space-y-1", m.mine && "flex flex-col items-end")}>
      <div className="flex flex-wrap items-baseline gap-2 text-xs">
        <span className="font-semibold">{m.author}</span><time dateTime={m.createdAt} className="text-muted-foreground">{date.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</time>
        {m.legacy && <span className="text-amber-500">Legacy · server-readable</span>}
        {m.editedAt && !m.deleted && <span className="text-muted-foreground">edited</span>}
      </div>
      <div className={cn("min-w-0 space-y-2", codeOnly ? "w-full" : "rounded-2xl px-3.5 py-2.5", !codeOnly && (m.mine ? "rounded-tr-sm bg-sky-500/15" : "rounded-tl-sm bg-muted"), m.deleted && "italic text-muted-foreground")}>
        {m.reply && <div className="border-l-2 border-primary/50 pl-2 text-xs text-muted-foreground">
          <span className="font-medium">{m.reply.author}</span> · {m.reply.body || "Attachment"}</div>}
        {m.deleted ? <p className="text-sm">Message deleted</p> : <>
          {m.body && <ChatMarkdown text={m.body} />}
          {m.attachments.map((a) => <Attachment key={a.id} item={a} room={room} token={token} ring={ring} ensureIdentity={ensureIdentity} />)}
        </>}
      </div>
      {translate && !ring && m.body && <ChatTranslation text={m.body} />}
      {!m.deleted && <div className="relative flex flex-wrap items-center gap-1">
        {m.reactions.map((r) => <button key={r.emoji} className={cn("rounded-full border px-2 py-0.5 text-xs", r.mine && "border-primary bg-primary/10")}
          onClick={() => onReact(m, r.emoji)}>{r.emoji} {r.count}</button>)}
        <Button variant="ghost" size="icon-xs" aria-label="Add reaction" onClick={() => setMenu(menu === "reactions" ? null : "reactions")}><Smile /></Button>
        <Button variant="ghost" size="icon-xs" aria-label="Message actions" onClick={() => setMenu(menu === "actions" ? null : "actions")}><MoreHorizontal /></Button>
        {menu === "reactions" && <div className="absolute top-full z-10 flex gap-1 rounded-lg border bg-background p-1 shadow-lg">
          {REACTIONS.map((emoji) => <button key={emoji} className="rounded px-2 py-1 hover:bg-muted" onClick={() => { onReact(m, emoji); setMenu(null) }}>{emoji}</button>)}</div>}
        {menu === "actions" && <div className="absolute top-full z-10 min-w-32 rounded-lg border bg-background p-1 shadow-lg">
          <button className="flex w-full items-center gap-2 rounded p-2 text-sm hover:bg-muted" onClick={() => { onReply(m); setMenu(null) }}><Reply className="size-4" /> Reply</button>
          {m.body && <button className="flex w-full items-center gap-2 rounded p-2 text-sm hover:bg-muted" disabled={!!ring}
            title={ring ? "Server translation cannot access encrypted messages." : undefined}
            onClick={() => { setTranslate(!translate); setMenu(null) }}><Languages className="size-4" /> {translate ? "Hide translation" : "Translate"}</button>}
          {m.mine && <>{!m.legacy && <button className="flex w-full items-center gap-2 rounded p-2 text-sm hover:bg-muted" onClick={() => { onEdit(m); setMenu(null) }}><Pencil className="size-4" /> Edit</button>}
            <button className="flex w-full items-center gap-2 rounded p-2 text-sm text-destructive hover:bg-muted" onClick={() => { onDelete(m); setMenu(null) }}><Trash2 className="size-4" /> Delete</button></>}
        </div>}
      </div>}
    </div>
  </article>
}

export default function ChatContent() {
  const [identity, setIdentity] = useState("")
  const identityRef = useRef("")
  const creatingIdentity = useRef<Promise<string> | null>(null)
  const [name, setName] = useState("Guest")
  const [avatar, setAvatar] = useState<string | null>(null)
  const [avatarFile, setAvatarFile] = useState<File | null>(null)
  const [savedRooms, setSavedRooms] = useState<SavedRoom[]>([])
  const [rooms, setRooms] = useState<ChatRoom[]>([PUBLIC_ROOM])
  const [publicGroups, setPublicGroups] = useState<ChatRoom[]>([])
  const [groupVisibility, setGroupVisibility] = useState<"public" | "private">("public")
  const [rings, setRings] = useState<Record<string, Keyring>>({})
  const [active, setActive] = useState(PUBLIC_ROOM.id)
  const activeRef = useRef(PUBLIC_ROOM.id)
  const [ready, setReady] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [more, setMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [connectionError, setConnectionError] = useState("")
  const [dialog, setDialog] = useState<Dialog>(null)
  const [fieldName, setFieldName] = useState("")
  const [password, setPassword] = useState("")
  const [invite, setInvite] = useState("")
  const [copied, setCopied] = useState(false)
  const [body, setBody] = useState("")
  const [speechPreview, setSpeechPreview] = useState<string | null>(null)
  const [files, setFiles] = useState<File[]>([])
  const [voiceInfo, setVoiceInfo] = useState<Map<File, VoiceInfo>>(new Map())
  const [reply, setReply] = useState<ChatMessage | null>(null)
  const [editing, setEditing] = useState<ChatMessage | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [results, setResults] = useState<ChatMessage[] | null>(null)
  const [drop, setDrop] = useState(false)
  const [unread, setUnread] = useState(false)
  const sidebar = useRef<PanelImperativeHandle>(null)
  const [collapsed, setCollapsed] = useState(false)
  const collapsedRef = useRef(false)
  const [animating, setAnimating] = useState(false)
  const animationTimer = useRef<number | undefined>(undefined)
  const scroll = useRef<HTMLDivElement>(null)
  const sendButton = useRef<HTMLButtonElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const stick = useRef(true)
  const lastId = useRef(0)
  const messagesRef = useRef<ChatMessage[]>([])
  useEffect(() => { messagesRef.current = messages }, [messages])
  const room = rooms.find((r) => r.id === active) || PUBLIC_ROOM
  const ring = rings[active]
  const token = savedRooms.find((r) => r.id === active)?.token
  const visibleRooms = [...rooms, ...publicGroups.filter((group) => !rooms.some((r) => r.id === group.id))]
  useEffect(() => {
    if (!ready) return
    let cancelled = false
    async function refresh() {
      try {
        const data = await chatRequest<{ rooms: ChatRoom[] }>("/groups/public", { identity })
        if (!cancelled) setPublicGroups(data.rooms)
      } catch { /* the chat connection reports server errors */ }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 10000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [ready, identity])
  useEffect(() => {
    if (!token || !identity || active === PUBLIC_ROOM.id) return
    let cancelled = false
    async function refresh() {
      try {
        const updated = await chatRequest<ChatRoom>(roomPath(active), { token, identity })
        if (!cancelled) setRooms((previous) => previous.map((r) => r.id === active && JSON.stringify(r) !== JSON.stringify(updated) ? updated : r))
      } catch { /* message polling handles expired sessions */ }
    }
    const timer = window.setInterval(() => void refresh(), 15000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [active, token, identity])

  useEffect(() => {
    const panel = sidebar.current
    if (!panel) return
    try {
      const width = Number(localStorage.getItem("rkhs-chat-sidebar-width"))
      if (window.innerWidth < 700 || width === 60) panel.collapse()
      else if (width >= 170 && width <= 700) panel.resize(width)
    } catch { /* use default */ }
    return () => window.clearTimeout(animationTimer.current)
  }, [])
  function toggleSidebar() {
    setAnimating(true)
    const panel = sidebar.current
    if (panel?.isCollapsed()) panel.expand()
    else panel?.collapse()
    window.clearTimeout(animationTimer.current)
    animationTimer.current = window.setTimeout(() => setAnimating(false), 220)
    try { if (panel) localStorage.setItem("rkhs-chat-sidebar-width", String(Math.round(panel.getSize().inPixels))) } catch { /* storage unavailable */ }
  }

  useEffect(() => {
    let cancelled = false
    async function restore() {
      let saved: Saved = {}
      try { saved = JSON.parse(localStorage.getItem(CHAT_STORAGE) || "{}") as Saved } catch { /* use defaults */ }
      const nextName = typeof saved.name === "string" && saved.name ? saved.name : `Guest ${Math.floor(1000 + Math.random() * 9000)}`
      const nextIdentity = typeof saved.identity === "string" ? saved.identity : ""
      const savedList = Array.isArray(saved.rooms) ? saved.rooms.filter((r) => r && typeof r.id === "string" && typeof r.token === "string") : []
      const restored = await Promise.all(savedList.map(async (r) => {
        try {
          const info = await chatRequest<ChatRoom>(roomPath(r.id), { token: r.token, identity: nextIdentity })
          return { info, saved: r }
        } catch { return null }
      }))
      if (cancelled) return
      identityRef.current = nextIdentity; setIdentity(nextIdentity); setName(nextName)
      const valid = restored.filter((r): r is NonNullable<typeof r> => !!r)
      setRooms([PUBLIC_ROOM, ...valid.map((r) => r.info)])
      setSavedRooms(savedList); setReady(true)
    }
    void restore()
    return () => { cancelled = true }
  }, [])
  useEffect(() => {
    if (!identity) return
    chatRequest<{ avatar: string | null }>("/identity", { identity }).then((r) => setAvatar(r.avatar)).catch(() => {})
  }, [identity])
  useEffect(() => {
    if (!ready) return
    try { localStorage.setItem(CHAT_STORAGE, JSON.stringify({ identity, name, rooms: savedRooms })) } catch { /* storage unavailable */ }
  }, [identity, name, savedRooms, ready])

  const ensureIdentity = useCallback(async () => {
    if (identityRef.current) return identityRef.current
    if (!creatingIdentity.current) {
      creatingIdentity.current = chatRequest<{ token: string }>("/identity", { method: "POST", json: { name } })
        .then((r) => { identityRef.current = r.token; setIdentity(r.token); return r.token })
        .finally(() => { creatingIdentity.current = null })
    }
    return creatingIdentity.current
  }, [name])

  useEffect(() => {
    if (!ready || (room.crypto && !ring)) return
    let cancelled = false, inFlight = false, first = true
    const controller = new AbortController()
    async function poll() {
      if (inFlight) return
      inFlight = true
      try {
        const known = [...new Set(messagesRef.current.flatMap((m) => [m.id, ...(m.reply ? [m.reply.id] : [])]))].slice(-500)
        const data = await chatRequest<{ messages: ChatMessage[]; more: boolean; removed: number[] }>(
          roomPath(active) + "/messages" + (known.length ? "?known=" + known.join(",") : ""), {
          identity, token, signal: controller.signal,
        })
        if (ring) data.messages = await Promise.all(data.messages.map((m) => decryptMessage(active, ring, m)))
        if (cancelled) return
        setConnectionError("")
        if (first) { setMessages(data.messages); setMore(data.more); first = false }
        else {
          const newest = data.messages.at(-1)?.id || 0
          if (newest > lastId.current && !stick.current) setUnread(true)
          setMessages((old) => {
            const removed = new Set(data.removed || [])
            const map = new Map(old.filter((m) => !removed.has(m.id)).map((m) => [m.id,
              m.reply && removed.has(m.reply.id) ? { ...m, reply: null } : m]))
            data.messages.forEach((m) => map.set(m.id, m))
            const merged = [...map.values()].sort((a, b) => a.id - b.id)
            return JSON.stringify(old) === JSON.stringify(merged) ? old : merged
          })
        }
        lastId.current = data.messages.at(-1)?.id || lastId.current
        setLoading(false)
      } catch (e) {
        if (!cancelled) {
          if (e instanceof ChatRequestError && e.status === 403 && active !== PUBLIC_ROOM.id && activeRef.current === active) {
            activeRef.current = PUBLIC_ROOM.id; stick.current = true; lastId.current = 0
            setRooms((p) => p.filter((r) => r.id !== active)); setSavedRooms((p) => p.filter((r) => r.id !== active))
            setActive(PUBLIC_ROOM.id); setMessages([]); setMore(false); setBody(""); setFiles([]); setVoiceInfo(new Map()); setReply(null); setEditing(null)
            setDialog(null); setSearchOpen(false); setQuery(""); setResults(null)
            setError("Private group access expired or was revoked. Join again with the current invite and password.")
          } else setConnectionError(e instanceof Error ? e.message : "Chat unavailable.")
          setLoading(false)
        }
      } finally { inFlight = false }
    }
    void poll()
    const timer = window.setInterval(() => { if (!document.hidden) void poll() }, 3000)
    const visible = () => { if (!document.hidden) void poll() }
    document.addEventListener("visibilitychange", visible)
    return () => { cancelled = true; controller.abort(); window.clearInterval(timer); document.removeEventListener("visibilitychange", visible) }
  }, [active, token, identity, ready, ring, room.crypto])

  useEffect(() => {
    if (room.crypto) {
      void Promise.resolve().then(() => setResults(query.trim() ? messages.filter((m) => m.body.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) : null))
      return
    }
    if (!ready || !searchOpen || !query.trim()) { void Promise.resolve().then(() => setResults(null)); return }
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      chatRequest<{ messages: ChatMessage[] }>(roomPath(active) + "/messages?q=" + encodeURIComponent(query.trim()), { identity, token, signal: controller.signal })
        .then((r) => { if (!controller.signal.aborted) setResults(r.messages) })
        .catch((e) => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Search failed.") })
    }, 350)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [active, token, identity, query, searchOpen, ready, room.crypto, messages])

  useLayoutEffect(() => {
    if (stick.current && scroll.current && !searchOpen) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [messages, searchOpen])

  function switchRoom(id: string) {
    if (id === active) return
    stick.current = true; lastId.current = 0; activeRef.current = id
    const next = rooms.find((r) => r.id === id)
    if (next?.crypto && !rings[id]) { setPassword(""); setDialog("unlock") }
    setConnectionError(""); setActive(id); setMessages([]); setMore(false); setLoading(true); setUnread(false)
    setBody(""); setFiles([]); setVoiceInfo(new Map()); setReply(null); setEditing(null); setQuery(""); setResults(null); setSearchOpen(false); setError("")
  }
  async function openRoom(group: ChatRoom) {
    if (group.id === PUBLIC_ROOM.id || savedRooms.some((r) => r.id === group.id)) {
      switchRoom(group.id); return
    }
    if (group.private || busy) return
    setBusy(true); setError("")
    try {
      const auth = await ensureIdentity()
      const result = await chatRequest<{ room: ChatRoom; token: string }>("/groups/join-public", {
        method: "POST", identity: auth, json: { id: group.id },
      })
      setRooms((p) => [...p.filter((r) => r.id !== group.id), result.room])
      setSavedRooms((p) => [...p.filter((r) => r.id !== group.id), { id: group.id, token: result.token }])
      switchRoom(group.id)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not join this group.") }
    finally { setBusy(false) }
  }
  function openDialog(d: Dialog) {
    if (d === "create") setGroupVisibility("public")
    setFieldName(d === "name" ? name : ""); setPassword(""); setInvite(""); setCopied(false); setAvatarFile(null); setError(""); setDialog(d)
  }
  const closeDialog = useCallback(() => setDialog(null), [])
  async function submitDialog(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError("")
    try {
      const auth = await ensureIdentity()
      if (dialog === "name") {
        await chatRequest("/identity", { method: "PUT", identity: auth, json: { name: fieldName.trim() } })
        setName(fieldName.trim())
        if (avatarFile) {
          const form = new FormData(); form.set("file", avatarFile)
          const profile = await chatRequest<{ avatar: string }>("/identity/avatar", { method: "POST", identity: auth, form, direct: true })
          setAvatar(profile.avatar)
        }
      } else if (dialog === "unlock") {
        if (!room.crypto) throw new Error("This room has no encryption configuration.")
        const unlocked = await unlockCrypto(password, room.crypto)
        setRings((p) => ({ ...p, [active]: unlocked })); setPassword(""); setDialog(null); return
      } else if (dialog === "password" || dialog === "upgrade") {
        const next = dialog === "upgrade" ? await createCrypto(password) : room.crypto && ring ? await createCrypto(password, ring) : null
        const result = await chatRequest<{ room: ChatRoom }>(roomPath(active) + "/password", {
          method: "POST", identity: auth, token, json: next ? { password: next.proof, crypto: next.crypto } : { password },
        })
        if (next) setRings((p) => ({ ...p, [active]: next.ring }))
        setRooms((p) => p.map((r) => r.id === result.room.id ? result.room : r))
        setPassword(""); setDialog("info"); return
      } else if (dialog === "create" || dialog === "join") {
        let nextRing: Keyring | undefined
        let payload: Record<string, unknown>
        if (dialog === "create") {
          if (groupVisibility === "public") {
            payload = { name: fieldName.trim(), visibility: "public" }
          } else {
            const created = await createCrypto(password)
            nextRing = created.ring; payload = { name: fieldName.trim(), visibility: "private", password: created.proof, crypto: created.crypto }
          }
        } else {
          const challenge = await chatRequest<{ encrypted: boolean; salt: string | null }>("/groups/challenge", {
            method: "POST", identity: auth, json: { invite: invite.trim() },
          })
          const proof = challenge.encrypted && challenge.salt ? (await derivePassword(password, challenge.salt)).proof : password
          payload = { invite: invite.trim(), password: proof }
        }
        const result = await chatRequest<{ room: ChatRoom; token: string }>(dialog === "create" ? "/groups" : "/groups/join", {
          method: "POST", identity: auth, json: payload,
        })
        if (result.room.crypto && !nextRing) nextRing = await unlockCrypto(password, result.room.crypto)
        if (nextRing) setRings((p) => ({ ...p, [result.room.id]: nextRing! }))
        setRooms((p) => [...p.filter((r) => r.id !== result.room.id), result.room])
        setSavedRooms((p) => [...p.filter((r) => r.id !== result.room.id), { id: result.room.id, token: result.token }])
        switchRoom(result.room.id)
        setDialog(null)
        if (dialog === "create") {
          if (!result.room.private) setPublicGroups((p) => [result.room, ...p.filter((r) => r.id !== result.room.id)])
          setDialog("info"); return
        }
      }
      setDialog(null)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save chat settings.") } finally { setBusy(false) }
  }
  async function removeAvatar() {
    setBusy(true); setError("")
    try {
      if (identityRef.current) await chatRequest("/identity/avatar", { method: "DELETE", identity: identityRef.current })
      setAvatar(null); setAvatarFile(null)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not remove profile image.") } finally { setBusy(false) }
  }
  async function leave() {
    if (!token || !window.confirm(room.private ? "Leave this private group? You will need its invite and password to rejoin." : "Leave this public group? You can join it again anytime.")) return
    setBusy(true)
    try {
      await chatRequest(roomPath(active) + "/leave", { method: "POST", token, identity })
      setRooms((p) => p.filter((r) => r.id !== active)); setSavedRooms((p) => p.filter((r) => r.id !== active))
      setRings((p) => { const next = { ...p }; delete next[active]; return next })
      setDialog(null); switchRoom(PUBLIC_ROOM.id)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not leave the group.") } finally { setBusy(false) }
  }
  function addFiles(incoming: FileList | File[]) {
    const combined = [...files, ...Array.from(incoming)]
    if (combined.length > 5 || combined.reduce((n, f) => n + f.size, 0) > 50 * 1024 * 1024) {
      setError("Attach up to five files totaling 50 MB."); return
    }
    setFiles(combined); setError("")
    for (const file of Array.from(incoming)) {
      if (file.type.startsWith("audio/")) void analyzeVoice(file).then((info) => {
        if (info) setVoiceInfo((p) => new Map(p).set(file, info))
      })
    }
  }
  function updateMessage(m: ChatMessage) {
    setMessages((old) => old.some((x) => x.id === m.id) ? old.map((x) => x.id === m.id ? m : x) : [...old, m].sort((a, b) => a.id - b.id))
    setResults((old) => old?.map((x) => x.id === m.id ? m : x) ?? null)
  }
  async function send(e?: FormEvent) {
    e?.preventDefault()
    if (busy || (!body.trim() && !files.length && !editing?.attachments.length)) return
    setBusy(true); setError("")
    const sendingRoom = active
    try {
      const auth = await ensureIdentity()
      let result: { message: ChatMessage }
      if (room.crypto && !ring) throw new Error("Unlock this room first.")
      if (editing) {
        const wireBody = ring ? await encryptText(active, ring, body, editing.attachments.map((a) => a.secret!).filter(Boolean)) : body
        result = await chatRequest(roomPath(active) + `/messages/${editing.id}`, { method: "PATCH", identity: auth, token, json: { body: wireBody } })
      } else {
        const form = new FormData()
        if (ring) {
          const secrets: FileSecret[] = files.map((f) => ({
            name: f.name, mime: /^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|ogg)|audio\/(mpeg|mp4|wav|ogg|webm))$/.test(f.type.split(";")[0]) ? f.type.split(";")[0] : "application/octet-stream",
            keyId: ring.active, fileId: newFileId(), ...(voiceInfo.get(f) || {}),
          }))
          form.set("body", await encryptText(active, ring, body, secrets))
          for (let i = 0; i < files.length; i++) form.append("files", await encryptFile(active, ring, files[i], secrets[i].fileId))
        } else {
          form.set("body", body); files.forEach((f) => form.append("files", f))
          form.set("voice", JSON.stringify(Object.fromEntries(files.flatMap((f, i) => {
            const info = voiceInfo.get(f); return info ? [[String(i), info]] : []
          }))))
        }
        if (reply) form.set("replyTo", String(reply.id))
        result = await chatRequest(roomPath(active) + "/messages", { method: "POST", identity: auth, token, form, direct: true })
      }
      if (ring) result.message = await decryptMessage(active, ring, result.message)
      if (sendingRoom === activeRef.current) {
        stick.current = true; setUnread(false); updateMessage(result.message)
        setBody(""); setFiles([]); setVoiceInfo(new Map()); setReply(null); setEditing(null); setQuery(""); setResults(null); setSearchOpen(false)
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not send message.") } finally { setBusy(false); composer.current?.focus() }
  }
  async function react(m: ChatMessage, emoji: string) {
    const targetRoom = active
    try {
      const auth = await ensureIdentity()
      const result = await chatRequest<{ message: ChatMessage }>(roomPath(active) + `/messages/${m.id}/reaction`, { method: "POST", identity: auth, token, json: { emoji } })
      const message = ring ? await decryptMessage(active, ring, result.message) : result.message
      if (activeRef.current === targetRoom) updateMessage(message)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not add reaction.") }
  }
  async function remove(m: ChatMessage) {
    if (!window.confirm("Permanently delete this message and its attachments?")) return
    const targetRoom = active
    try {
      await chatRequest(roomPath(active) + `/messages/${m.id}`, { method: "DELETE", identity, token })
      if (activeRef.current === targetRoom) {
        setMessages((p) => p.filter((x) => x.id !== m.id).map((x) => x.reply?.id === m.id ? { ...x, reply: null } : x))
        setResults((p) => p?.filter((x) => x.id !== m.id).map((x) => x.reply?.id === m.id ? { ...x, reply: null } : x) ?? null)
      }
    } catch (e) { setError(e instanceof Error ? e.message : "Could not delete message.") }
  }
  async function clearHistory(e: FormEvent) {
    e.preventDefault()
    if (fieldName !== "CLEAR") return
    setBusy(true); setError("")
    try {
      await chatRequest(roomPath(active) + "/history", { method: "DELETE", identity, token, admin: password })
      setMessages([]); setResults(null); setMore(false); setReply(null); setEditing(null); setDialog(null); setPassword("")
    } catch (e) { setError(e instanceof Error ? e.message : "Could not clear history.") } finally { setBusy(false) }
  }
  async function older() {
    if (!messages.length || busy) return
    setBusy(true)
    const targetRoom = active
    const el = scroll.current, oldHeight = el?.scrollHeight || 0, oldTop = el?.scrollTop || 0
    try {
      const data = await chatRequest<{ messages: ChatMessage[]; more: boolean }>(roomPath(active) + `/messages?before=${messages[0].id}`, { identity, token })
      if (activeRef.current !== targetRoom) return
      if (ring) data.messages = await Promise.all(data.messages.map((m) => decryptMessage(active, ring, m)))
      stick.current = false; setMessages((p) => [...data.messages.filter((m) => !p.some((x) => x.id === m.id)), ...p]); setMore(data.more)
      window.requestAnimationFrame(() => { if (el) el.scrollTop = oldTop + el.scrollHeight - oldHeight })
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load older messages.") } finally { setBusy(false) }
  }
  async function copyInvite() {
    if (!room.invite) return
    try {
      if (navigator.clipboard) await navigator.clipboard.writeText(room.invite)
      else { const input = document.getElementById("chat-invite") as HTMLInputElement | null; input?.select(); if (!document.execCommand("copy")) throw new Error() }
      setCopied(true)
    } catch { setError("Select and copy the invite code manually.") }
  }

  return <div className="relative h-full min-h-0 overflow-hidden bg-background">
    {(connectionError || error) && <div role="alert" className="absolute top-2 right-3 z-30 flex max-w-md items-center gap-2 rounded-lg border bg-background p-2 text-sm text-destructive shadow-lg">
      <span>{error || connectionError}</span>{error && <Button variant="ghost" size="icon-xs" aria-label="Dismiss error" onClick={() => setError("")}><X /></Button>}</div>}
    <ResizablePanelGroup orientation="horizontal" className={cn("chat-panels", animating && "chat-panels-animate")}
      onLayoutChanged={() => {
        try { if (sidebar.current) localStorage.setItem("rkhs-chat-sidebar-width", String(Math.round(sidebar.current.getSize().inPixels))) } catch { /* storage unavailable */ }
      }}>
      <ResizablePanel id="chat-conversations" panelRef={sidebar} defaultSize="240px" minSize="170px" maxSize="60%"
        collapsible collapsedSize="60px" onResize={(size) => {
        const next = size.inPixels < 100
        if (next !== collapsedRef.current) {
          collapsedRef.current = next; setCollapsed(next); setAnimating(true)
          window.clearTimeout(animationTimer.current)
          animationTimer.current = window.setTimeout(() => setAnimating(false), 220)
        }
      }}>
        <aside className="flex h-full min-h-0 flex-col overflow-hidden bg-muted/30">
          <div className={cn("flex h-12 shrink-0 items-center gap-1 border-b px-2", collapsed ? "justify-center" : "justify-between")}>
            {!collapsed && <h2 className="truncate px-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">Chats</h2>}
            <Button variant="ghost" size="icon-sm" title={collapsed ? "Expand conversations" : "Collapse conversations"}
              aria-label={collapsed ? "Expand conversations" : "Collapse conversations"} onClick={toggleSidebar}>
              {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}</Button>
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto overflow-x-hidden p-2">
            {visibleRooms.map((r) => <button type="button" key={r.id} title={r.name} aria-label={r.name} aria-current={active === r.id ? "page" : undefined}
              className={cn("flex w-full items-center gap-2 rounded-lg text-left text-sm transition-colors", collapsed ? "justify-center py-1" : "px-2 py-1.5",
                active === r.id ? "bg-sky-500/15 font-medium text-foreground" : "text-muted-foreground hover:bg-muted")}
              onClick={() => void openRoom(r)}>
              <GroupAvatar room={r} token={savedRooms.find((saved) => saved.id === r.id)?.token} />
              {!collapsed && <span className="truncate animate-in fade-in duration-200 motion-reduce:animate-none">{r.name}</span>}
            </button>)}
          </div>
          <div className="space-y-1 border-t p-2">
            <Button variant="ghost" size={collapsed ? "icon" : "sm"} className={collapsed ? "mx-auto flex" : "w-full justify-start"}
              title="Create group" aria-label="Create group" disabled={!ready || busy} onClick={() => openDialog("create")}><Plus />{!collapsed && "Create group"}</Button>
            <Button variant="ghost" size={collapsed ? "icon" : "sm"} className={collapsed ? "mx-auto flex" : "w-full justify-start"}
              title="Join a group" aria-label="Join a group" disabled={!ready || busy} onClick={() => openDialog("join")}><LockKeyhole />{!collapsed && "Join group"}</Button>
            <button type="button" title={name} aria-label="Manage your profile" onClick={() => openDialog("name")}
              className={cn("flex w-full items-center gap-2 rounded-lg p-1.5 hover:bg-muted", collapsed && "justify-center")}>
              <Avatar name={name} src={avatar} />{!collapsed && <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">{name}</span>}
            </button>
          </div>
        </aside>
      </ResizablePanel>
      <ResizableHandle withHandle aria-label="Resize conversations sidebar" />
      <ResizablePanel id="chat-room" minSize="38%">
      <section className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background/50">
        <header className="flex h-12 shrink-0 items-center gap-2 border-b bg-card px-3">
          <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" disabled={room.id === PUBLIC_ROOM.id}
            onClick={() => openDialog("info")} title={room.id === PUBLIC_ROOM.id ? "Public chat" : "Group profile"}>
            <GroupAvatar room={room} token={token} className="size-8" />
            <span className="truncate text-sm font-semibold">{room.name}</span>
            {room.crypto && <LockKeyhole className="size-3.5 shrink-0 text-muted-foreground" aria-label="End-to-end encrypted" />}
          </button>
          <Button variant="ghost" size="icon-sm" aria-label="Search messages" onClick={() => { setSearchOpen(!searchOpen); setQuery(""); setResults(null) }}><Search /></Button>
          {(room.id === PUBLIC_ROOM.id || room.owner) && <Button variant="ghost" size="icon-sm" aria-label="Clear chat history" onClick={() => openDialog("clear")}><Trash2 /></Button>}
          {room.id !== PUBLIC_ROOM.id && <Button variant="ghost" size="icon-sm" aria-label="Group info" onClick={() => openDialog("info")}><UserRound /></Button>}
        </header>
        {searchOpen && <div className="border-b p-2"><Input autoFocus placeholder="Search message text…" value={query} onChange={(e) => setQuery(e.target.value)} /></div>}
        <ScrollArea className="chat-message-scroll min-h-0 flex-1" viewportRef={scroll} onViewportScroll={() => {
          const el = scroll.current
          if (el) { stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 70; if (stick.current) setUnread(false) }
        }}>
          <div className="flex min-h-full flex-col gap-4 p-3 sm:p-5">
          {!searchOpen && more && <div className="text-center"><Button variant="outline" size="sm" disabled={busy} onClick={() => void older()}>Load older messages</Button></div>}
          {room.crypto && !ring && <div className="space-y-2 text-center"><LockKeyhole className="mx-auto size-6" />
            <p className="text-sm">Unlock this encrypted room to read messages.</p>
            <Button onClick={() => openDialog("unlock")}>Unlock room</Button></div>}
          {loading && (!room.crypto || ring) && <p className="text-center text-sm text-muted-foreground">Loading messages…</p>}
          {!loading && searchOpen && query.trim() && results?.length === 0 && <p className="text-center text-sm text-muted-foreground">No matching messages.</p>}
          {!loading && (!room.crypto || ring) && !(searchOpen && query.trim()) && !messages.length && <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-muted-foreground">
            <MessageCircle className="size-8" /><p className="text-sm">No messages yet. Start the conversation.</p></div>}
          {(searchOpen && query.trim() ? results || [] : messages).map((m) => <MessageCard key={m.id} message={m} room={active} token={token} ring={ring} ensureIdentity={ensureIdentity}
            onReply={(item) => { setReply(item); setEditing(null); composer.current?.focus() }}
            onEdit={(item) => { setEditing(item); setReply(null); setBody(item.body); setFiles([]); composer.current?.focus() }}
            onDelete={(item) => void remove(item)} onReact={(item, emoji) => void react(item, emoji)} />)}
          </div>
        </ScrollArea>
        {unread && <button className="bg-primary/10 py-1 text-xs text-primary" onClick={() => {
          stick.current = true; setUnread(false); if (scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
        }}>New messages · Jump to latest</button>}
        <form className={cn("border-t bg-card px-2 py-1.5 sm:px-3", drop && "bg-sky-500/10")} onSubmit={(e) => {
          e.preventDefault()
          if ((e.nativeEvent as SubmitEvent).submitter === sendButton.current) void send(e)
        }}
          onDragOver={(e) => { e.preventDefault(); setDrop(true) }} onDragLeave={() => setDrop(false)}
          onDrop={(e) => { e.preventDefault(); setDrop(false); if (!editing) addFiles(e.dataTransfer.files) }}>
          {(reply || editing) && <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border-l-2 border-sky-500 bg-muted px-3 py-1 text-xs">
            <span className="truncate">{editing ? "Editing message" : `Replying to ${reply?.author}`}</span>
            <Button type="button" variant="ghost" size="icon-xs" aria-label="Cancel reply or edit" onClick={() => { if (editing) setBody(""); setEditing(null); setReply(null) }}><X /></Button></div>}
          {!!files.length && <div className="mb-2 flex flex-wrap gap-1">{files.map((f, i) => <span key={i} className="flex items-center gap-1 rounded-full border px-2 py-1 text-xs">
            <Paperclip className="size-3" />{f.name} · {chatSize(f.size)}
            <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((p) => p.filter((_, n) => n !== i))}><X className="size-3" /></button></span>)}</div>}
          {files.map((f, i) => voiceInfo.get(f) && <PendingVoice key={i} file={f} info={voiceInfo.get(f)!} />)}
          <div className="flex flex-wrap items-end gap-1">
            <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = "" }} />
            <Button type="button" variant="ghost" size="icon-sm" title="Attach files" aria-label="Attach files" disabled={!!editing || busy} onClick={() => fileInput.current?.click()}><Paperclip /></Button>
            <textarea ref={composer} dir={chatTextDirection(body)} value={body} onChange={(e) => setBody(e.target.value)} maxLength={8000} rows={1}
              placeholder={editing ? "Edit your message…" : "Write a message…"} className="chat-composer block min-w-32 flex-1 resize-none rounded-lg bg-muted/50 px-3 py-1.5 text-sm outline-none focus:ring-1 focus:ring-sky-500 placeholder:text-muted-foreground"
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && speechPreview === null) { e.preventDefault(); void send(e) } }} />
            {!editing && <VoiceRecorder key={`voice-${active}`} disabled={busy || speechPreview !== null} onError={setError} onRecorded={(file, info) => {
              setVoiceInfo((p) => new Map(p).set(file, info)); addFiles([file])
            }} />}
            {!editing && !room.crypto && <LiveDictation key={`dictation-${active}`} ensureIdentity={ensureIdentity} onError={setError} onPreview={setSpeechPreview}
              onText={(text) => setBody((p) => (p ? p.trimEnd() + " " : "") + text)} />}
            <Button ref={sendButton} type="submit" aria-label={editing ? "Save message" : "Send message"} className="rounded-lg bg-sky-600 text-white hover:bg-sky-700" disabled={!ready || busy || speechPreview !== null || (!!room.crypto && !ring) || (!body.trim() && !files.length && !editing?.attachments.length)}><Send /> <span className="hidden sm:inline">{editing ? "Save" : "Send"}</span></Button>
          </div>
          {speechPreview !== null && <div className="mb-2 rounded-lg bg-sky-500/10 px-3 py-2 text-sm" aria-live="polite">
            <span className="mr-2 inline-flex items-center gap-1.5 text-xs font-medium text-sky-500"><span className="size-2 animate-pulse rounded-full bg-sky-500" /> Listening</span>
            <span dir={chatTextDirection(speechPreview)} className="text-muted-foreground">{speechPreview || "Speak now…"}</span>
          </div>}
        </form>
      </section>
      </ResizablePanel>
    </ResizablePanelGroup>
    {dialog && <Modal title={dialog === "create" ? "Create group" : dialog === "join" ? "Join private group" : dialog === "name" ? "Display name" : dialog === "password" ? "Change group password" : dialog === "clear" ? "Clear chat history" : dialog === "unlock" ? "Unlock encrypted room" : dialog === "upgrade" ? "Enable encryption" : "Group info"} close={closeDialog}>
      {dialog === "clear" ? <form className="space-y-3" onSubmit={(e) => void clearHistory(e)}>
        <p className="text-sm text-destructive">Permanently remove every message and attachment in this room for everyone.</p>
        {room.id === PUBLIC_ROOM.id && <label className="block space-y-1 text-sm"><span>Server chat admin token</span>
          <Input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="off" /></label>}
        <label className="block space-y-1 text-sm"><span>Type CLEAR to confirm</span>
          <Input required value={fieldName} onChange={(e) => setFieldName(e.target.value)} /></label>
        <Button type="submit" variant="destructive" disabled={busy || fieldName !== "CLEAR"}>Clear history</Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form> : dialog === "info" ? <div className="space-y-3">
        {token && <GroupProfile key={room.id} room={room} token={token} identity={identity} onUpdate={(updated) => setRooms((p) => p.map((r) => r.id === updated.id ? updated : r))} />}
        {room.private && <>
          <p className="border-t pt-3 text-sm text-muted-foreground">Share this invite code and the group password with the people you want to join.</p>
          <Input id="chat-invite" readOnly value={room.invite || ""} onFocus={(e) => e.target.select()} />
        </>}
        {!room.private && <p className="text-sm text-muted-foreground">Anyone with server access can join and read this group.</p>}
        <div className="flex flex-wrap gap-2">{room.private && <Button variant="outline" onClick={() => void copyInvite()}>{copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy invite"}</Button>}
          {room.private && room.owner && !room.crypto && <Button variant="outline" onClick={() => openDialog("upgrade")}><LockKeyhole /> Enable encryption</Button>}
          {room.private && room.owner && <Button variant="outline" onClick={() => openDialog("password")}><LockKeyhole /> Change password</Button>}
          <Button variant="destructive" disabled={busy} onClick={() => void leave()}><LogOut /> Leave group</Button></div>
      </div> : <form onSubmit={(e) => void submitDialog(e)} className="space-y-3">
        {(dialog === "create" || dialog === "name") && <label className="block space-y-1 text-sm"><span>{dialog === "name" ? "Your name" : "Group name"}</span>
          <Input autoFocus required maxLength={dialog === "name" ? 32 : 64} value={fieldName} onChange={(e) => setFieldName(e.target.value)} /></label>}
        {dialog === "name" && <div className="space-y-2">
          <Avatar name={name} src={avatar} />
          <label className="block space-y-1 text-sm"><span>Profile image (PNG, JPEG, WebP or GIF, up to 2 MB)</span>
            <Input type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => {
              const f = e.target.files?.[0]
              if (f && f.size > 2 * 1024 * 1024) { setError("Profile image must be at most 2 MB."); e.target.value = ""; return }
              setAvatarFile(f || null)
            }} /></label>
          {avatar && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void removeAvatar()}>Remove profile image</Button>}
        </div>}
        {dialog === "join" && <label className="block space-y-1 text-sm"><span>Invite code</span>
          <Input autoFocus required maxLength={128} value={invite} onChange={(e) => setInvite(e.target.value)} /></label>}
        {dialog === "create" && <div className="space-y-2">
          <p className="text-sm font-medium">Group visibility</p>
          <div className="grid grid-cols-2 gap-2">
            {(["public", "private"] as const).map((visibility) => <button key={visibility} type="button" aria-pressed={groupVisibility === visibility}
              className={cn("rounded-lg border p-3 text-left text-sm transition-colors", groupVisibility === visibility ? "border-sky-500 bg-sky-500/10" : "hover:bg-muted")}
              onClick={() => { setGroupVisibility(visibility); setPassword("") }}>
              <span className="block font-medium">{visibility === "public" ? "Public" : "Private"}</span>
              <span className="text-xs text-muted-foreground">{visibility === "public" ? "Anyone can join" : "Password and encryption"}</span>
            </button>)}
          </div>
        </div>}
        {dialog !== "name" && (dialog !== "create" || groupVisibility === "private") && <label className="block space-y-1 text-sm"><span>Group password</span>
          <Input required type="password" autoComplete={dialog === "create" ? "new-password" : "current-password"} minLength={8} maxLength={128} value={password} onChange={(e) => setPassword(e.target.value)} /></label>}
        {dialog === "password" && <p className="text-sm text-muted-foreground">Changing the password creates a new invite and revokes other sessions. Share the new invite and password with members you want to keep.</p>}
        {dialog === "create" && <p className="text-xs text-muted-foreground">{groupVisibility === "private"
          ? "Private groups encrypt messages and files in your browser. Use a strong password and HTTPS."
          : "Public groups are listed for everyone with server access. Messages are readable by the server."}</p>}
        {dialog === "upgrade" && <p className="text-sm text-amber-500">New messages will be encrypted. Existing history and previously stored copies remain server-readable. Other members must rejoin with the new invite and password.</p>}
        {dialog === "unlock" && <p className="text-xs text-muted-foreground">Your password unlocks the room key locally. It is not sent to the server.</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy}>{dialog === "create" ? "Create group" : dialog === "join" ? "Join group" : dialog === "password" ? "Change password" : dialog === "unlock" ? "Unlock" : dialog === "upgrade" ? "Enable encryption" : "Save name"}</Button>
      </form>}
      {dialog === "info" && error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </Modal>}
  </div>
}
