import test from "node:test"
import assert from "node:assert/strict"
import { DEVELOPER_TOOLS, DEVELOPER_WORKSPACES, encodeText, isWorkspaceKind, transformText } from "../lib/developer-tools.ts"
import { convertTimestamp, decodeJwt, formatJson, formatYaml, makeUuid } from "../lib/developer-formats.ts"

test("categorized workspaces contain the expected tool types", () => {
  for (const kind of Object.keys(DEVELOPER_WORKSPACES)) {
    assert.equal(isWorkspaceKind(kind), true)
    assert.ok(DEVELOPER_TOOLS.some((tool) => tool.kind === kind))
  }
  assert.equal(isWorkspaceKind("inspect"), false)
  assert.equal(isWorkspaceKind(undefined), false)
})

test("encodings round trip UTF-8 and ASCII", () => {
  for (const id of ["binary", "hex", "octal", "base32", "base64", "url", "unicode"]) {
    for (const text of ["", "Hello world!", "فارسی 🌍 café\n"]) {
      assert.equal(encodeText(id, encodeText(id, text), true), text, id)
    }
  }
  assert.equal(encodeText("ascii", "ABC"), "65 66 67")
  assert.equal(encodeText("ascii", "65 66 67", true), "ABC")
  assert.throws(() => encodeText("ascii", "é"))
  assert.throws(() => encodeText("hex", "ff", true))
  assert.throws(() => encodeText("binary", "0101", true))
  assert.throws(() => encodeText("base32", "MZ======", true))
  assert.throws(() => encodeText("base64", "%%%=", true))
  assert.throws(() => encodeText("unicode", "U+D800", true))
})

test("RFC 4648 Base32 vectors and NATO", () => {
  for (const [plain, encoded] of [["f", "MY======"], ["fo", "MZXQ===="], ["foo", "MZXW6==="], ["foobar", "MZXW6YTBOI======"]]) {
    assert.equal(encodeText("base32", plain), encoded)
    assert.equal(encodeText("base32", encoded.replace(/=+$/, ""), true), plain)
  }
  assert.equal(encodeText("nato", encodeText("nato", "Hi 42!"), true), "HI 42!")
})

test("text transforms and ciphers", () => {
  assert.equal(transformText("reverse", "a👩‍💻b"), "b👩‍💻a")
  assert.equal(transformText("rot13", "Hello, World!"), "Uryyb, Jbeyq!")
  assert.equal(transformText("atbash", "Abc XYZ"), "Zyx CBA")
  const shifted = transformText("caesar", "Abc Z! فارسی", -29)
  assert.equal(transformText("caesar", shifted, -29, true), "Abc Z! فارسی")
  assert.equal(transformText("sup", "123"), "¹²³")
  assert.equal(transformText("sub", "123ae"), "₁₂₃ₐₑ")
  assert.equal(transformText("upside", transformText("upside", "Hello!")), "Hello!")
})

test("formatters preserve JSON numbers and reject invalid input", () => {
  const source = '{"n":90071992547409931234,"a":[1,{"b":"x, y"}]}'
  assert.equal(formatJson(source, true), source)
  assert.match(formatJson(source), /90071992547409931234/)
  assert.deepEqual(JSON.parse(formatJson(source)), JSON.parse(source))
  assert.throws(() => formatJson('{"a":}'))
  assert.match(formatYaml("a: 1\nb: [true, false]"), /a: 1/)
  assert.throws(() => formatYaml("a: ["))
})

test("JWT decoding, timestamps and UUIDs", () => {
  const jwt = Buffer.from('{"alg":"HS256"}').toString("base64url") + "." + Buffer.from('{"sub":"123"}').toString("base64url") + ".sig"
  assert.deepEqual(decodeJwt(jwt).payload, { sub: "123" })
  assert.throws(() => decodeJwt("bad"))
  assert.equal(convertTimestamp("0", "seconds").toISOString(), "1970-01-01T00:00:00.000Z")
  assert.equal(convertTimestamp("1000", "milliseconds").getTime(), 1000)
  assert.throws(() => convertTimestamp("abc", "seconds"))
  assert.match(makeUuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
})
