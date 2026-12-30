export type DeveloperKind = "encoding" | "transform" | "cipher" | "format" | "inspect" | "compare" | "generate" | "http"
export type WorkspaceKind = "encoding" | "transform" | "cipher" | "format"
export const DEVELOPER_WORKSPACES: Record<WorkspaceKind, { name: string; description: string }> = {
  encoding: { name: "Encoders and decoders", description: "Choose an encoding and convert text in either direction." },
  transform: { name: "Text transforms", description: "Choose a transformation for your text." },
  cipher: { name: "Ciphers", description: "Choose a cipher and shift or substitute Latin letters." },
  format: { name: "Formatters", description: "Format, validate or compact structured documents." },
}
export function isWorkspaceKind(kind: DeveloperKind | undefined): kind is WorkspaceKind {
  return kind === "encoding" || kind === "transform" || kind === "cipher" || kind === "format"
}
export const DEVELOPER_TOOLS = [
  { id: "ascii", name: "ASCII", kind: "encoding", description: "Convert ASCII characters to decimal codes." },
  { id: "binary", name: "Binary", kind: "encoding", description: "Convert UTF-8 bytes to binary and back." },
  { id: "hex", name: "Hexadecimal", kind: "encoding", description: "Convert UTF-8 bytes to hexadecimal and back." },
  { id: "octal", name: "Octal", kind: "encoding", description: "Convert UTF-8 bytes to octal and back." },
  { id: "base32", name: "Base32", kind: "encoding", description: "Encode or decode RFC 4648 Base32." },
  { id: "base64", name: "Base64", kind: "encoding", description: "Encode or decode UTF-8 Base64." },
  { id: "url", name: "URL encoding", kind: "encoding", description: "Encode or decode a URL component." },
  { id: "html", name: "HTML entities", kind: "encoding", description: "Escape or unescape HTML entities." },
  { id: "unicode", name: "Unicode", kind: "encoding", description: "Convert characters to Unicode code points." },
  { id: "nato", name: "NATO alphabet", kind: "encoding", description: "Convert letters and digits to phonetic words." },
  { id: "reverse", name: "Text reverser", kind: "transform", description: "Reverse text by grapheme." },
  { id: "upper", name: "Uppercase", kind: "transform", description: "Convert text to uppercase." },
  { id: "lower", name: "Lowercase", kind: "transform", description: "Convert text to lowercase." },
  { id: "random", name: "Random case", kind: "transform", description: "Randomize the case of letters." },
  { id: "upside", name: "Upside down", kind: "transform", description: "Flip supported characters and reverse their order." },
  { id: "sup", name: "Superscript", kind: "transform", description: "Convert supported characters to superscript." },
  { id: "sub", name: "Subscript", kind: "transform", description: "Convert supported characters to subscript." },
  { id: "caesar", name: "Caesar cipher", kind: "cipher", description: "Shift Latin letters by a chosen amount." },
  { id: "atbash", name: "Atbash cipher", kind: "cipher", description: "Reverse the Latin alphabet." },
  { id: "rot13", name: "ROT13", kind: "cipher", description: "Rotate Latin letters by 13 places." },
  { id: "rotn", name: "ROT N", kind: "cipher", description: "Rotate Latin letters by a chosen amount." },
  { id: "json", name: "JSON formatter", kind: "format", description: "Format, validate and minify JSON." },
  { id: "yaml", name: "YAML formatter", kind: "format", description: "Validate and format YAML." },
  { id: "xml", name: "XML formatter", kind: "format", description: "Validate, format and compact XML." },
  { id: "jwt", name: "JWT decoder", kind: "inspect", description: "Inspect JWT headers and claims locally." },
  { id: "timestamp", name: "Timestamp converter", kind: "inspect", description: "Convert Unix timestamps and dates." },
  { id: "diff", name: "Code diff viewer", kind: "compare", description: "Compare text and code by line or word." },
  { id: "regex", name: "Regex tester", kind: "inspect", description: "Test regular expressions and inspect matches." },
  { id: "hash", name: "Hash and checksum", kind: "inspect", description: "Generate text or file hashes and CRC32." },
  { id: "uuid", name: "UUID generator", kind: "generate", description: "Generate random version 4 UUIDs." },
  { id: "http", name: "HTTP request tester", kind: "http", description: "Send requests to server-allowlisted origins." },
] as const
export type DeveloperId = typeof DEVELOPER_TOOLS[number]["id"]

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
const utf8 = new TextEncoder()
const decoder = new TextDecoder("utf-8", { fatal: true })
const nato = ["Alfa", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel", "India", "Juliett", "Kilo", "Lima", "Mike", "November", "Oscar", "Papa", "Quebec", "Romeo", "Sierra", "Tango", "Uniform", "Victor", "Whiskey", "X-ray", "Yankee", "Zulu"]
const digits = ["Zero", "One", "Two", "Tree", "Fower", "Fife", "Six", "Seven", "Eight", "Niner"]
const NATO = new Map([...nato.map((s, i) => [String.fromCharCode(65 + i), s] as const), ...digits.map((s, i) => [String(i), s] as const)])
const NATO_REVERSE = new Map([...NATO].map(([key, value]) => [value.toLowerCase(), key]))

function base32Encode(bytes: Uint8Array) {
  let bits = 0, value = 0, output = ""
  for (const byte of bytes) {
    value = (value << 8) | byte; bits += 8
    while (bits >= 5) { bits -= 5; output += BASE32[(value >>> bits) & 31] }
  }
  if (bits) output += BASE32[(value << (5 - bits)) & 31]
  return output.padEnd(Math.ceil(output.length / 8) * 8, "=")
}

function base32Decode(text: string) {
  const clean = text.replace(/\s/g, "").toUpperCase()
  if (!/^[A-Z2-7]*={0,6}$/.test(clean)) throw new Error("Invalid Base32 characters.")
  let bits = 0, value = 0
  const bytes: number[] = []
  for (const char of clean.replace(/=+$/, "")) {
    value = (value << 5) | BASE32.indexOf(char); bits += 5
    if (bits >= 8) { bits -= 8; bytes.push((value >>> bits) & 255) }
  }
  const result = Uint8Array.from(bytes)
  const canonical = base32Encode(result)
  if (clean !== canonical && clean !== canonical.replace(/=+$/, "")) throw new Error("Invalid Base32 length or padding.")
  return result
}

function scalar(token: string) {
  if (!/^U\+[0-9a-f]{1,6}$/i.test(token)) throw new Error("Use Unicode values such as U+0041.")
  const n = parseInt(token.slice(2), 16)
  if (n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) throw new Error("Invalid Unicode code point.")
  return String.fromCodePoint(n)
}
function codePoint(char: string) { return "U+" + char.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0") }
function decodeBytes(bytes: number[]) {
  try { return decoder.decode(Uint8Array.from(bytes)) } catch { throw new Error("The bytes are not valid UTF-8.") }
}

export function encodeText(id: DeveloperId, text: string, decode = false): string {
  if (id === "url") {
    try { return decode ? decodeURIComponent(text) : encodeURIComponent(text) } catch { throw new Error("Invalid URL encoding or Unicode input.") }
  }
  if (id === "html") {
    if (decode) {
      if (typeof document === "undefined") throw new Error("HTML decoding requires a browser.")
      const el = document.createElement("textarea")
      el.innerHTML = text.replace(/</g, "&lt;")
      return el.value
    }
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;")
  }
  if (id === "unicode") return decode ? text.trim().split(/[\s,]+/).filter(Boolean).map(scalar).join("") : Array.from(text, codePoint).join(" ")
  if (id === "nato") {
    if (!decode) return Array.from(text.toUpperCase(), (c) => NATO.get(c) ?? (c === " " ? "/" : codePoint(c))).join(" ")
    return text.trim().split(/\s+/).filter(Boolean).map((token) => {
      if (token === "/") return " "
      const char = NATO_REVERSE.get(token.toLowerCase())
      if (char) return char
      return scalar(token)
    }).join("")
  }
  if (id === "base32") return decode ? decodeBytes(Array.from(base32Decode(text))) : base32Encode(utf8.encode(text))
  if (id === "base64") {
    if (!decode) {
      const bytes = utf8.encode(text)
      let raw = ""
      for (const b of bytes) raw += String.fromCharCode(b)
      return btoa(raw)
    }
    const clean = text.replace(/\s/g, "")
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean)) throw new Error("Invalid Base64 characters.")
    try {
      const raw = atob(clean)
      const canonical = btoa(raw)
      if (clean !== canonical && clean !== canonical.replace(/=+$/, "")) throw new Error()
      return decodeBytes(Array.from(raw, (c) => c.charCodeAt(0)))
    } catch { throw new Error("Invalid Base64 or UTF-8 data.") }
  }
  const bases: Partial<Record<DeveloperId, [number, number]>> = { ascii: [10, 0], binary: [2, 8], hex: [16, 2], octal: [8, 3] }
  const base = bases[id]
  if (!base) throw new Error("Unsupported encoding.")
  const [radix, width] = base
  if (!decode) {
    if (id === "ascii" && Array.from(text).some((c) => c.codePointAt(0)! > 127)) throw new Error("ASCII supports characters U+0000 to U+007F.")
    return Array.from(utf8.encode(text), (b) => b.toString(radix).padStart(width, "0")).join(" ")
  }
  const clean = text.trim()
  if (!clean) return ""
  let tokens = clean.split(/[\s,:]+/)
  if (id === "hex" || id === "binary") {
    if (tokens.some((s) => s.length % width !== 0)) throw new Error("Use complete byte groups.")
    tokens = tokens.flatMap((s) => s.match(new RegExp(".{1," + width + "}", "g")) ?? [])
  }
  const pattern = radix === 2 ? /^[01]{8}$/ : radix === 16 ? /^[0-9a-f]{2}$/i : radix === 8 ? /^[0-7]{1,3}$/ : /^\d{1,3}$/
  if (tokens.some((s) => !pattern.test(s))) throw new Error("Invalid numeric codes.")
  const bytes = tokens.map((s) => parseInt(s, radix))
  if (bytes.some((b) => b > (id === "ascii" ? 127 : 255))) throw new Error("A code is outside the allowed range.")
  return decodeBytes(bytes)
}

const supers = "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ"
const subs = "\u2080\u2081\u2082\u2083\u2084\u2085\u2086\u2087\u2088\u2089\u208a\u208b\u208c\u208d\u208e\u2090\u2091\u2095\u1d62\u2c7c\u2096\u2097\u2098\u2099\u2092\u209a\u1d63\u209b\u209c\u1d64\u1d65\u2093"
const superKeys = "0123456789+-=()abcdefghijklmnopqrstuvwxyz".replace("q", "")
const subKeys = "0123456789+-=()aehijklmnoprstuvx"
const flipPairs = ["a\u0250", "bq", "c\u0254", "dp", "e\u01dd", "f\u025f", "g\u0183", "h\u0265", "i\u1d09", "j\u027e", "k\u029e", "l\u05df", "m\u026f", "nu", "r\u0279", "t\u0287", "v\u028c", "w\u028d", "y\u028e", "!\u00a1", "?\u00bf", "()", "[]", "{}"]
const flips = new Map<string, string>()
for (const pair of flipPairs) {
  const [a, b] = Array.from(pair)
  if (!flips.has(a) && !flips.has(b)) { flips.set(a, b); flips.set(b, a) }
}
function graphemes(text: string) {
  return typeof Intl.Segmenter === "function" ? Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(text), (s) => s.segment) : Array.from(text)
}

export function transformText(id: DeveloperId, text: string, shift = 3, decode = false) {
  if (id === "upper") return text.toUpperCase()
  if (id === "lower") return text.toLowerCase()
  if (id === "random") return Array.from(text, (c) => Math.random() < 0.5 ? c.toUpperCase() : c.toLowerCase()).join("")
  if (id === "reverse") return graphemes(text).reverse().join("")
  if (id === "upside") return graphemes(text).reverse().map((c) => flips.get(c) ?? c).join("")
  if (id === "sup" || id === "sub") {
    const keys = Array.from(id === "sup" ? superKeys : subKeys), values = Array.from(id === "sup" ? supers : subs)
    const table = new Map(keys.map((k, i) => [k, values[i] ?? k]))
    return Array.from(text, (c) => table.get(c) ?? c).join("")
  }
  if (["caesar", "atbash", "rot13", "rotn"].includes(id)) {
    if (!Number.isSafeInteger(shift)) throw new Error("Enter a whole-number shift.")
    const amount = id === "rot13" ? 13 : shift * (decode ? -1 : 1)
    return text.replace(/[a-z]/gi, (c) => {
      const base = c >= "a" ? 97 : 65, n = c.charCodeAt(0) - base
      return String.fromCharCode(base + (id === "atbash" ? 25 - n : ((n + amount % 26) % 26 + 26) % 26))
    })
  }
  throw new Error("Unsupported transform.")
}
