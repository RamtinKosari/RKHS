export type GeneratorGroup = "secrets" | "random" | "content"
export const GENERATOR_GROUPS: Record<GeneratorGroup, { name: string; description: string }> = {
  secrets: { name: "Passwords and tokens", description: "Generate passwords, passphrases and secure tokens." },
  random: { name: "Random data", description: "Generate strings, numbers, UUIDs, choices and dice rolls." },
  content: { name: "Content and design", description: "Create QR codes, placeholder text and color palettes." },
}
export const GENERATORS = [
  { id: "password", name: "Password generator", group: "secrets", description: "Generate passwords with chosen character sets." },
  { id: "passphrase", name: "Passphrase generator", group: "secrets", description: "Generate memorable random word sequences." },
  { id: "token", name: "Token generator", group: "secrets", description: "Generate cryptographically random tokens and key strings." },
  { id: "string", name: "Random strings", group: "random", description: "Generate strings from a chosen alphabet." },
  { id: "number", name: "Random numbers", group: "random", description: "Generate integers in a chosen range." },
  { id: "uuid", name: "UUID generator", group: "random", description: "Generate random version 4 UUIDs." },
  { id: "choice", name: "Random choices", group: "random", description: "Pick or shuffle items from a list." },
  { id: "dice", name: "Dice roller", group: "random", description: "Roll dice with a chosen number of sides." },
  { id: "qr", name: "QR code generator", group: "content", description: "Create and download QR codes." },
  { id: "lorem", name: "Lorem ipsum", group: "content", description: "Generate placeholder words, sentences or paragraphs." },
  { id: "palette", name: "Color palettes", group: "content", description: "Generate harmonious color palettes." },
] as const
export type GeneratorId = typeof GENERATORS[number]["id"]

export const ALPHABETS = {
  lower: "abcdefghijklmnopqrstuvwxyz",
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
  digits: "0123456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.?/",
}
export const AMBIGUOUS = /[Il1O0o|]/g

// Rejection sampling avoids modulo bias, including for non-power-of-two ranges.
export function randomBelow(limit: number) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 0x100000000) throw new Error("Invalid random range.")
  const ceiling = Math.floor(0x100000000 / limit) * limit
  const sample = new Uint32Array(1)
  do { crypto.getRandomValues(sample) } while (sample[0] >= ceiling)
  return sample[0] % limit
}
export function shuffle<T>(items: readonly T[]) {
  const result = [...items]
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomBelow(i + 1)
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}
export function randomString(length: number, alphabet: string, required: string[] = []) {
  const chars = Array.from(new Set(Array.from(alphabet)))
  const groups = required.map((g) => Array.from(new Set(Array.from(g))))
  if (!Number.isInteger(length) || length < 1 || length > 1024 || !chars.length || length < groups.length ||
    groups.some((g) => !g.length || g.some((c) => !chars.includes(c)))) throw new Error("Choose a valid length and character set.")
  for (let attempt = 0; attempt < 1000; attempt++) {
    const result = Array.from({ length }, () => chars[randomBelow(chars.length)])
    if (groups.every((group) => result.some((c) => group.includes(c)))) return result.join("")
  }
  throw new Error("Could not satisfy the selected character sets. Increase the length.")
}
export function secureToken(bytes: number, format: "hex" | "base64url") {
  if (!Number.isInteger(bytes) || bytes < 16 || bytes > 128) throw new Error("Choose 16 to 128 random bytes.")
  const data = crypto.getRandomValues(new Uint8Array(bytes))
  if (format === "hex") return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join("")
  return btoa(String.fromCharCode(...data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

// A local word list. Entropy is log2(list length) per independently selected word.
export const WORDS = (
  "acorn amber anchor apple apron arrow atlas autumn " +
  "badge bamboo beacon berry birch blanket blossom breeze " +
  "cabin cactus candle canyon cedar cherry circle cloud " +
  "daisy dawn delta desert diamond dolphin dream drift " +
  "eagle earth echo elm ember engine evening fable " +
  "falcon feather fern field flame forest frost garden " +
  "gentle ginger glacier globe golden granite grape grove " +
  "harbor hazel helium hill honey horizon island ivory " +
  "jacket jasmine jewel juniper kettle lagoon lantern laurel " +
  "lemon linen lotus lunar maple meadow melody metal " +
  "mint mist moon moss mountain nectar north ocean " +
  "olive opal orbit orchid otter pebble pepper pine " +
  "planet plum pond poppy quartz quiet rabbit rain " +
  "raven reed river robin rocket rose ruby sage " +
  "sand satin scarlet shell silver sky snow solar " +
  "spark spring star stone summer tide valley willow"
).split(" ")
export function passphrase(count: number, separator: string, capitalize: boolean) {
  if (!Number.isInteger(count) || count < 4 || count > 32) throw new Error("Choose 4 to 32 words.")
  return Array.from({ length: count }, () => {
    const word = WORDS[randomBelow(WORDS.length)]
    return capitalize ? word[0].toUpperCase() + word.slice(1) : word
  }).join(separator)
}
export function randomNumbers(min: number, max: number, count: number, unique: boolean) {
  const span = max - min + 1
  if (![min, max, count].every(Number.isSafeInteger) || min < -1_000_000_000 || max > 1_000_000_000 ||
    span < 1 || count < 1 || count > 1000 || (unique && count > span)) throw new Error("Choose a valid range and count.")
  if (!unique) return Array.from({ length: count }, () => min + randomBelow(span))
  const chosen = new Set<number>()
  for (let j = span - count; j < span; j++) {
    const candidate = randomBelow(j + 1)
    chosen.add(chosen.has(candidate) ? j : candidate)
  }
  return shuffle(Array.from(chosen, (n) => min + n))
}
export function chooseItems(items: string[], count: number, unique: boolean) {
  if (!items.length || items.length > 1000 || !Number.isInteger(count) || count < 1 || count > 1000 ||
    (unique && count > items.length)) throw new Error("Choose a valid list and number of selections.")
  return unique ? shuffle(items).slice(0, count) : Array.from({ length: count }, () => items[randomBelow(items.length)])
}
export function rollDice(count: number, sides: number) {
  if (!Number.isInteger(count) || count < 1 || count > 100 || !Number.isInteger(sides) || sides < 2 || sides > 1_000_000)
    throw new Error("Choose 1 to 100 dice and 2 to 1,000,000 sides.")
  return Array.from({ length: count }, () => randomBelow(sides) + 1)
}

const LOREM = "lorem ipsum dolor sit amet consectetur adipiscing elit sed eiusmod tempor incididunt labore dolore magna aliqua enim minim veniam quis nostrud exercitation ullamco laboris nisi aliquip commodo consequat duis aute irure reprehenderit voluptate velit esse cillum fugiat nulla pariatur excepteur sint occaecat cupidatat proident sunt culpa officia deserunt mollit anim laborum".split(" ")
export function lorem(count: number, unit: "words" | "sentences" | "paragraphs", start: boolean) {
  const limit = unit === "words" ? 1000 : unit === "sentences" ? 100 : 20
  if (!Number.isInteger(count) || count < 1 || count > limit) throw new Error("Choose a count from 1 to " + limit + ".")
  const word = () => LOREM[randomBelow(LOREM.length)]
  const sentence = () => {
    const words = Array.from({ length: 6 + randomBelow(10) }, word)
    return words[0][0].toUpperCase() + words[0].slice(1) + " " + words.slice(1).join(" ") + "."
  }
  if (unit === "words") {
    const words = Array.from({ length: count }, word)
    if (start) for (let i = 0; i < Math.min(2, count); i++) words[i] = LOREM[i]
    return words.join(" ")
  }
  const parts = Array.from({ length: count }, () => unit === "sentences" ? sentence() : Array.from({ length: 3 + randomBelow(4) }, sentence).join(" "))
  if (start) parts[0] = "Lorem ipsum dolor sit amet, consectetur adipiscing elit." + (unit === "paragraphs" ? " " + parts[0] : "")
  return parts.join(unit === "paragraphs" ? "\n\n" : " ")
}

export type PaletteMode = "random" | "analogous" | "complementary" | "triadic" | "monochromatic"
function hslHex(h: number, s: number, l: number) {
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => {
    const k = (n + h / 30) % 12
    const c = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))
    return Math.round(255 * c).toString(16).padStart(2, "0")
  }
  return "#" + f(0) + f(8) + f(4)
}
function hexHsl(hex: string) {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) throw new Error("Choose a six-digit hex color.")
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l]
}
export function palette(count: number, mode: PaletteMode, base: string) {
  if (!Number.isInteger(count) || count < 2 || count > 12) throw new Error("Choose 2 to 12 colors.")
  const [h, s, l] = hexHsl(base)
  return Array.from({ length: count }, (_, i) => {
    if (mode === "random") return hslHex(randomBelow(360), (45 + randomBelow(46)) / 100, (32 + randomBelow(42)) / 100)
    const hue = mode === "analogous" ? h + (i - (count - 1) / 2) * 25
      : mode === "complementary" ? h + (i % 2 ? 180 : 0)
      : mode === "triadic" ? h + (i % 3) * 120 : h
    const cycle = Math.floor(i / (mode === "complementary" ? 2 : mode === "triadic" ? 3 : count))
    const anchor = Math.max(0.12, Math.min(0.88, l))
    const step = Math.ceil(cycle / 2)
    const light = mode === "monochromatic" ? 0.18 + i * 0.64 / (count - 1)
      : cycle === 0 ? l : cycle % 2 ? anchor + (0.96 - anchor) * step / 4 : anchor - (anchor - 0.04) * step / 4
    return hslHex((hue % 360 + 360) % 360, s, light)
  })
}
