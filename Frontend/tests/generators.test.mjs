import test from "node:test"
import assert from "node:assert/strict"
import React from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { QRCodeSVG } from "qrcode.react"
import {
  ALPHABETS, GENERATORS, GENERATOR_GROUPS, WORDS, chooseItems, lorem, palette, passphrase,
  randomBelow, randomNumbers, randomString, rollDice, secureToken, shuffle,
} from "../lib/generators.ts"

test("generator catalog and word list", () => {
  assert.equal(new Set(GENERATORS.map((g) => g.id)).size, GENERATORS.length)
  assert.ok(GENERATORS.every((g) => g.group in GENERATOR_GROUPS))
  assert.equal(WORDS.length, 128)
  assert.equal(new Set(WORDS).size, WORDS.length)
})
test("secure strings, tokens and passphrases", () => {
  const groups = Object.values(ALPHABETS)
  const password = randomString(24, groups.join(""), groups)
  assert.equal(password.length, 24)
  assert.ok(groups.every((g) => Array.from(password).some((c) => g.includes(c))))
  assert.throws(() => randomString(2, "ab", ["a", "b", "c"]))
  assert.throws(() => randomBelow(0))
  assert.match(secureToken(32, "hex"), /^[0-9a-f]{64}$/)
  assert.match(secureToken(32, "base64url"), /^[A-Za-z0-9_-]{43}$/)
  assert.throws(() => secureToken(1, "hex"))
  const phrase = passphrase(16, "-", false).split("-")
  assert.equal(phrase.length, 16)
  assert.ok(phrase.every((word) => WORDS.includes(word)))
})
test("random data stays in range and handles uniqueness", () => {
  const values = randomNumbers(-3, 3, 7, true)
  assert.equal(new Set(values).size, 7)
  assert.ok(values.every((v) => v >= -3 && v <= 3))
  assert.throws(() => randomNumbers(0, 1, 3, true))
  assert.deepEqual([...shuffle(["a", "b", "c"])].sort(), ["a", "b", "c"])
  assert.deepEqual([...chooseItems(["a", "b"], 2, true)].sort(), ["a", "b"])
  assert.throws(() => chooseItems([], 1, false))
  assert.ok(rollDice(20, 6).every((v) => v >= 1 && v <= 6))
  assert.throws(() => rollDice(1, 1))
})
test("placeholder counts and palettes", () => {
  assert.equal(lorem(10, "words", true).split(/\s+/).length, 10)
  assert.equal(lorem(1, "sentences", true), "Lorem ipsum dolor sit amet, consectetur adipiscing elit.")
  assert.equal(lorem(3, "paragraphs", true).split("\n\n").length, 3)
  for (const mode of ["random", "analogous", "complementary", "triadic", "monochromatic"]) {
    const colors = palette(5, mode, "#3b82f6")
    assert.equal(colors.length, 5)
    assert.ok(colors.every((c) => /^#[0-9a-f]{6}$/.test(c)))
  }
  assert.throws(() => palette(5, "random", "bad"))
})

test("QR renderer accepts the maximum supported payload at high correction", () => {
  const svg = renderToStaticMarkup(React.createElement(QRCodeSVG, { value: "x".repeat(1000), level: "H", marginSize: 4 }))
  assert.match(svg, /^<svg/)
  assert.match(svg, /viewBox=/)
  assert.match(svg, /<path/)
})
