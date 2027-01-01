import { apiUrl } from "@/lib/api"
import type { ChatCrypto, FileSecret } from "./chat-crypto"

export type ChatRoom = { id: string; name: string; private: boolean; invite?: string; owner?: boolean; description?: string; avatarVersion?: string | null; crypto?: ChatCrypto | null }
export type SavedRoom = { id: string; token: string }
export type ChatAttachment = { id: string; name: string; mime: string; size: number; secret?: FileSecret; kind?: "voice" | null; duration?: number | null; waveform?: number[] | null }
export type ChatMessage = {
  id: number; author: string; avatar?: string | null; body: string; mine: boolean; createdAt: string; editedAt: string | null
  deleted: boolean; legacy?: boolean; attachments: ChatAttachment[]
  reactions: { emoji: string; count: number; mine: boolean }[]
  reply: { id: number; author: string; body: string } | null
}
export const PUBLIC_ROOM: ChatRoom = { id: "public", name: "Public chat", private: false }
export const REACTIONS = ["👍", "❤️", "😂", "🎉", "👀"]
export const CHAT_STORAGE = "rkhs-chat-v1"

export function chatHeaders(identity?: string, token?: string) {
  const headers: Record<string, string> = {}
  if (identity) headers["X-Chat-Identity"] = identity
  if (token) headers["X-Chat-Token"] = token
  return headers
}

export class ChatRequestError extends Error {
  constructor(message: string, public status: number) { super(message) }
}

export async function chatRequest<T>(path: string, options: {
  method?: string; identity?: string; token?: string; admin?: string; json?: unknown; form?: FormData; direct?: boolean; signal?: AbortSignal
} = {}): Promise<T> {
  const headers = chatHeaders(options.identity, options.token)
  if (options.admin) headers["X-Chat-Admin"] = options.admin
  if (options.json !== undefined) headers["Content-Type"] = "application/json"
  const response = await fetch(apiUrl("/api/chat" + path, { absolute: options.direct }), {
    method: options.method || "GET", headers, signal: options.signal, cache: "no-store",
    body: options.form || (options.json !== undefined ? JSON.stringify(options.json) : undefined),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new ChatRequestError(data.error || `Chat request failed (${response.status}).`, response.status)
  return data as T
}

export async function chatFile(room: string, file: string, token?: string, inline = false, signal?: AbortSignal) {
  const path = `/api/chat/rooms/${encodeURIComponent(room)}/files/${encodeURIComponent(file)}${inline ? "?inline=1" : ""}`
  const response = await fetch(apiUrl(path, { absolute: true }), { headers: chatHeaders(undefined, token), signal, cache: "no-store" })
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data.error || "Could not load the attachment.")
  }
  return response.blob()
}

export function chatSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`
}
