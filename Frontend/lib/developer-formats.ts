import { CORE_SCHEMA, dump, load } from "js-yaml"

export function formatJson(text: string, compact = false) {
  if (text.length > 100_000) throw new Error("JSON input is limited to 100,000 characters.")
  JSON.parse(text)
  // Keep the original number and string tokens, including large integer values.
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:]+/g) ?? []
  if (compact) return tokens.join("")
  let depth = 0, output = ""
  const newline = () => "\n" + "  ".repeat(depth)
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]
    if (token === "{" || token === "[") {
      output += token
      if (tokens[i + 1] !== (token === "{" ? "}" : "]")) {
        depth++
        if (depth > 100) throw new Error("JSON nesting is limited to 100 levels.")
        output += newline()
      }
    } else if (token === "}" || token === "]") {
      if (tokens[i - 1] !== (token === "}" ? "{" : "[")) { depth--; output += newline() }
      output += token
    } else if (token === ",") output += "," + newline()
    else if (token === ":") output += ": "
    else output += token
  }
  return output
}

export function formatYaml(text: string) {
  if (text.length > 100_000) throw new Error("YAML input is limited to 100,000 characters.")
  const value = load(text, { schema: CORE_SCHEMA })
  return value === undefined ? "" : dump(value, { schema: CORE_SCHEMA, lineWidth: 100 })
}

export function formatXml(text: string, compact = false) {
  if (text.length > 100_000) throw new Error("XML input is limited to 100,000 characters.")
  if (/<!DOCTYPE/i.test(text)) throw new Error("XML document types are not supported.")
  const doc = new DOMParser().parseFromString(text, "application/xml")
  if (doc.querySelector("parsererror")) throw new Error("Invalid XML.")
  function indent(element: Element, depth: number) {
    if (element.getAttribute("xml:space") === "preserve") return
    const nodes = Array.from(element.childNodes)
    if (nodes.some((n) => n.nodeType === Node.CDATA_SECTION_NODE || (n.nodeType === Node.TEXT_NODE && n.textContent?.trim()))) return
    if (nodes.some((n) => n.nodeType === Node.TEXT_NODE && !/[\r\n]/.test(n.textContent ?? ""))) return
    const significant = nodes.filter((n) => n.nodeType !== Node.TEXT_NODE)
    if (!significant.length) return
    nodes.filter((n) => n.nodeType === Node.TEXT_NODE).forEach((n) => n.remove())
    for (const node of significant) {
      if (node.nodeType === Node.ELEMENT_NODE) indent(node as Element, depth + 1)
      if (!compact) element.insertBefore(doc.createTextNode("\n" + "  ".repeat(depth + 1)), node)
    }
    if (!compact) element.appendChild(doc.createTextNode("\n" + "  ".repeat(depth)))
  }
  indent(doc.documentElement, 0)
  return new XMLSerializer().serializeToString(doc)
}

export function decodeJwt(token: string) {
  const parts = token.trim().split(".")
  if (parts.length !== 3 || !parts[0] || !parts[1]) throw new Error("Enter a three-part JWT (JWS).")
  function decodePart(part: string) {
    if (!/^[A-Za-z0-9_-]+$/.test(part)) throw new Error("Invalid base64url segment.")
    try {
      const raw = atob(part.replace(/-/g, "+").replace(/_/g, "/"))
      const bytes = Uint8Array.from(raw, (c) => c.charCodeAt(0))
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown
    } catch { throw new Error("A JWT segment is not valid UTF-8 JSON.") }
  }
  return { header: decodePart(parts[0]), payload: decodePart(parts[1]), signature: parts[2] }
}

export function makeUuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 15) | 64
  bytes[8] = (bytes[8] & 63) | 128
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-")
}

export function convertTimestamp(value: string, unit: "seconds" | "milliseconds") {
  if (!value.trim() || !/^-?\d+(?:\.\d+)?$/.test(value.trim())) throw new Error("Enter a numeric Unix timestamp.")
  const date = new Date(Number(value) * (unit === "seconds" ? 1000 : 1))
  if (!Number.isFinite(date.getTime())) throw new Error("Timestamp is outside the supported date range.")
  return date
}
