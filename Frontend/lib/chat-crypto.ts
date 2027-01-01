// Shared-password encryption for private chat content. Keys never go to the server.
import type { ChatAttachment, ChatMessage } from "./chat"

export type ChatCrypto = { version: 1; salt: string; envelope: string }
export type Keyring = { active: string; keys: Record<string, string> }
export type FileSecret = { name: string; mime: string; keyId: string; fileId: string; kind?: "voice"; duration?: number; waveform?: number[] }
type Payload = { text: string; files: FileSecret[] }
const enc = new TextEncoder()
const dec = new TextDecoder()

function subtle() {
  if (!globalThis.crypto?.subtle) throw new Error("Encrypted chat requires HTTPS or localhost. Open RKHS through a secure connection.")
  return crypto.subtle
}
function random(n: number) { subtle(); return crypto.getRandomValues(new Uint8Array(n)) }
function b64(bytes: Uint8Array) {
  let s = ""
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192))
  return btoa(s)
}
function un64(value: string) { return Uint8Array.from(atob(value), (c) => c.charCodeAt(0)) }
function hex(bytes: Uint8Array) { return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("") }
async function aes(raw: Uint8Array) {
  return subtle().importKey("raw", raw as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["encrypt", "decrypt"])
}
async function seal(raw: string, data: Uint8Array, aad: string) {
  const iv = random(12)
  const encrypted = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: iv as Uint8Array<ArrayBuffer>, additionalData: enc.encode(aad) },
    await aes(un64(raw)), data as Uint8Array<ArrayBuffer>))
  const result = new Uint8Array(iv.length + encrypted.length); result.set(iv); result.set(encrypted, iv.length)
  return result
}
async function unseal(raw: string, data: Uint8Array, aad: string) {
  if (data.length < 28) throw new Error("Invalid encrypted content.")
  return new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: data.slice(0, 12) as Uint8Array<ArrayBuffer>, additionalData: enc.encode(aad) },
    await aes(un64(raw)), data.slice(12) as Uint8Array<ArrayBuffer>))
}
export async function derivePassword(password: string, salt: string) {
  const base = await subtle().importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"])
  const bits = new Uint8Array(await subtle().deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: un64(salt) as Uint8Array<ArrayBuffer>, iterations: 600000 }, base, 512))
  return { wrapping: b64(bits.slice(0, 32)), proof: b64(bits.slice(32)) }
}
export async function createCrypto(password: string, previous?: Keyring) {
  const salt = b64(random(16)), { wrapping, proof } = await derivePassword(password, salt)
  const id = hex(random(16)), ring: Keyring = { active: id, keys: { ...(previous?.keys || {}), [id]: b64(random(32)) } }
  const envelope = b64(await seal(wrapping, enc.encode(JSON.stringify(ring)), "rkhs-chat-keyring-v1"))
  return { crypto: { version: 1 as const, salt, envelope }, proof, ring }
}
export async function unlockCrypto(password: string, config: ChatCrypto): Promise<Keyring> {
  const { wrapping } = await derivePassword(password, config.salt)
  try {
    const ring = JSON.parse(dec.decode(await unseal(wrapping, un64(config.envelope), "rkhs-chat-keyring-v1"))) as Keyring
    if (!ring.keys?.[ring.active]) throw new Error()
    return ring
  } catch { throw new Error("Incorrect password or damaged encryption data.") }
}
export async function encryptText(room: string, ring: Keyring, text: string, files: FileSecret[]) {
  const key = ring.keys[ring.active]
  const bytes = await seal(key, enc.encode(JSON.stringify({ text, files } satisfies Payload)), room + ":message:" + ring.active)
  return `enc1:${ring.active}:${b64(bytes)}`
}
export async function encryptFile(room: string, ring: Keyring, file: Blob, fileId: string) {
  const bytes = await seal(ring.keys[ring.active], new Uint8Array(await file.arrayBuffer()), room + ":file:" + ring.active + ":" + fileId)
  return new File([bytes as Uint8Array<ArrayBuffer>], "encrypted.bin", { type: "application/octet-stream" })
}
export function newFileId() { return hex(random(16)) }
export async function decryptFile(room: string, ring: Keyring, item: ChatAttachment, blob: Blob) {
  const id = item.secret?.keyId, key = id && ring.keys[id]
  if (!id || !key) throw new Error("The key for this attachment is unavailable.")
  const data = await unseal(key, new Uint8Array(await blob.arrayBuffer()), room + ":file:" + id + ":" + item.secret?.fileId)
  return new Blob([data as Uint8Array<ArrayBuffer>], { type: item.mime })
}
export async function decryptMessage(room: string, ring: Keyring, message: ChatMessage): Promise<ChatMessage> {
  if (!message.body.startsWith("enc1:")) return { ...message, legacy: true }
  try {
    const match = /^enc1:([a-f0-9]{32}):(.+)$/.exec(message.body)
    if (!match || !ring.keys[match[1]]) throw new Error()
    const payload = JSON.parse(dec.decode(await unseal(ring.keys[match[1]], un64(match[2]), room + ":message:" + match[1]))) as Payload
    if (typeof payload.text !== "string" || !Array.isArray(payload.files)) throw new Error()
    return { ...message, body: payload.text, attachments: message.attachments.map((a, i) => {
      const secret = payload.files[i]
      return secret ? { ...a, name: secret.name, mime: secret.mime, kind: secret.kind, duration: secret.duration, waveform: secret.waveform, secret } : a
    }), reply: message.reply ? { ...message.reply, body: "Original message" } : null }
  } catch {
    return { ...message, body: "Unable to decrypt this message.", attachments: [], reply: null }
  }
}
