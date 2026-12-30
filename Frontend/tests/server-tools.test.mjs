import test from "node:test"
import assert from "node:assert/strict"
import { SERVER_TOOLS, SERVER_GROUPS, counterRate, formatBytes } from "../lib/server-tools.ts"

test("server tool catalog has valid groups", () => {
  assert.equal(SERVER_TOOLS.length, 6)
  assert.equal(new Set(SERVER_TOOLS.map((t) => t.id)).size, 6)
  assert.ok(SERVER_TOOLS.every((t) => t.group in SERVER_GROUPS))
})
test("metric formatting and counter resets", () => {
  assert.equal(formatBytes(1024), "1.0 KiB")
  assert.equal(formatBytes(1024 ** 3), "1.0 GiB")
  assert.equal(counterRate(300, 100, 2), 100)
  assert.equal(counterRate(10, 100, 2), 0)
  assert.equal(counterRate(100, 10, 0), 0)
})
