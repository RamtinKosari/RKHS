"use client"

import { useEffect, useRef, useState } from "react"
import { ImagePlus, Trash2, Users } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { chatHeaders, chatRequest, type ChatRoom } from "@/lib/chat"

type Member = { id: string; name: string; owner: boolean; avatar: string | null }

export function GroupAvatar({ room, token, className }: { room: ChatRoom; token?: string; className?: string }) {
  const [url, setUrl] = useState("")
  useEffect(() => {
    if (!room.avatarVersion || (room.private && !token)) return
    const controller = new AbortController()
    let objectUrl = ""
    fetch(`/api/chat/rooms/${encodeURIComponent(room.id)}/avatar?v=${encodeURIComponent(room.avatarVersion)}`, {
      headers: chatHeaders(undefined, token), signal: controller.signal, cache: "no-store",
    }).then((response) => {
      if (!response.ok) throw new Error("Group image unavailable.")
      return response.blob()
    }).then((blob) => {
      if (!controller.signal.aborted) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl) }
    }).catch(() => {})
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); setUrl("") }
  }, [room.id, room.private, room.avatarVersion, token])
  return <span className={cn("flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-sky-500/15 text-sm font-semibold text-sky-600 dark:text-sky-400", className)}>
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {url ? <img src={url} alt="" className="size-full object-cover" /> : room.id !== "public" ? Array.from(room.name.trim()).slice(0, 2).join("").toUpperCase() : <Users className="size-4" />}
  </span>
}

export function GroupProfile({ room, token, identity, onUpdate }: {
  room: ChatRoom; token: string; identity: string; onUpdate: (room: ChatRoom) => void
}) {
  const [name, setName] = useState(room.name)
  const [description, setDescription] = useState(room.description || "")
  const [editing, setEditing] = useState(false)
  const [members, setMembers] = useState<Member[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const path = `/rooms/${encodeURIComponent(room.id)}`
  useEffect(() => {
    let cancelled = false
    chatRequest<{ members: Member[] }>(path + "/members", { token, identity })
      .then((r) => { if (!cancelled) setMembers(r.members) })
      .catch((e) => { if (!cancelled) setError(e instanceof Error ? e.message : "Could not load members.") })
    return () => { cancelled = true }
  }, [path, token, identity])
  async function save() {
    setBusy(true); setError("")
    try {
      const result = await chatRequest<{ room: ChatRoom }>(path + "/profile", {
        method: "PATCH", token, identity, json: { name: name.trim(), description },
      })
      onUpdate(result.room); setEditing(false)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save group profile.") }
    finally { setBusy(false) }
  }
  async function image(file?: File) {
    if (file && file.size > 2 * 1024 * 1024) { setError("Group images must be at most 2 MB."); return }
    setBusy(true); setError("")
    try {
      const form = new FormData()
      if (file) form.set("file", file)
      const result = await chatRequest<{ avatarVersion: string | null }>(path + "/avatar", {
        method: file ? "POST" : "DELETE", token, identity, ...(file ? { form } : {}),
      })
      onUpdate({ ...room, avatarVersion: result.avatarVersion })
    } catch (e) { setError(e instanceof Error ? e.message : "Could not update group image.") }
    finally { setBusy(false) }
  }
  return <div className="space-y-4">
    <div className="flex items-center gap-3">
      <GroupAvatar room={room} token={token} className="size-16 text-xl" />
      <div className="min-w-0 flex-1"><h3 className="break-words font-semibold">{room.name}</h3>
        <p className="text-xs text-muted-foreground">{room.crypto ? "End-to-end encrypted" : room.private ? "Private group" : "Public group"}</p></div>
      {room.owner && !editing && <Button variant="outline" size="sm" onClick={() => { setName(room.name); setDescription(room.description || ""); setEditing(true) }}>Edit profile</Button>}
    </div>
    {editing ? <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
      <label className="block space-y-1 text-sm"><span>Group name</span><Input required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} /></label>
      <label className="block space-y-1 text-sm"><span>Description</span><textarea maxLength={500} value={description} onChange={(e) => setDescription(e.target.value)}
        className="min-h-20 w-full rounded-md border bg-background p-2 text-sm" /></label>
      <div className="flex flex-wrap gap-2">
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) void image(f); e.target.value = "" }} />
        <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}><ImagePlus /> Group image</Button>
        {room.avatarVersion && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void image()}><Trash2 /> Remove image</Button>}
      </div>
      <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy || !name.trim()}>Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button></div>
    </form> : <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">{room.description || "No description yet."}</p>}
    <div className="space-y-2 border-t pt-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold"><Users className="size-4" /> Members {members && `(${members.length})`}</h3>
      <div className="max-h-44 space-y-1 overflow-y-auto">
        {!members && !error && <p className="text-xs text-muted-foreground">Loading members…</p>}
        {members?.map((m) => <div key={m.id} className="flex items-center gap-2 rounded-md p-1 text-sm">
          <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-xs">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {m.avatar ? <img src={m.avatar} alt="" className="size-full object-cover" /> : m.name.slice(0, 2).toUpperCase()}</span>
          <span className="min-w-0 flex-1 truncate">{m.name}</span>{m.owner && <span className="text-xs text-muted-foreground">Owner</span>}
        </div>)}
      </div>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </div>
}
