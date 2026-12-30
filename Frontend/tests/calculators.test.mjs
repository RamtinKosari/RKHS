import test from "node:test"
import assert from "node:assert/strict"
import {
  CALCULATORS, CALCULATOR_GROUPS, STORAGE_UNITS, UNIT_SETS, bitwise, compound, convertUnit,
  dateDifference, evaluateExpression, loan, parseInteger, percentage, shiftDate, utcDate,
} from "../lib/calculators.ts"

const near = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) < tolerance, actual + " vs " + expected)

test("calculator catalog has unique IDs and valid groups", () => {
  assert.equal(new Set(CALCULATORS.map((c) => c.id)).size, CALCULATORS.length)
  assert.ok(CALCULATORS.every((c) => c.group in CALCULATOR_GROUPS))
})
test("expression precedence and scientific functions", () => {
  assert.equal(evaluateExpression("-2^2"), -4)
  assert.equal(evaluateExpression("2^3^2"), 512)
  assert.equal(evaluateExpression("2^-2"), .25)
  assert.equal(evaluateExpression("(12 + 8) / 4 + 5!"), 125)
  assert.equal(evaluateExpression("sin(90) + cos(180)"), 0)
  near(evaluateExpression("sin(pi / 2)", "radians"), 1)
  near(evaluateExpression("sqrt(9) + 20% + ans", "degrees", 2), 5.2)
  for (const expression of ["1/0", "sqrt(-1)", "tan(90)", "171!", "2(3)", "alert(1)", "1 +", "(2"]) {
    assert.throws(() => evaluateExpression(expression), expression)
  }
})
test("percentages and arbitrary precision bases", () => {
  assert.equal(percentage("of", 20, 50), 10)
  assert.equal(percentage("ratio", 25, 100), 25)
  assert.equal(percentage("change", 100, 125), 25)
  near(percentage("difference", 80, 120), 40)
  assert.throws(() => percentage("ratio", 1, 0))
  assert.equal(parseInteger("-0xff", 16), BigInt(-255))
  assert.equal(parseInteger("100000000000000000000", 10).toString(16), "56bc75e2d63100000")
  assert.equal(bitwise("xor", BigInt(7), BigInt(3)), BigInt(4))
  assert.equal(bitwise("not", BigInt(0), BigInt(0)), BigInt(-1))
  assert.throws(() => parseInteger("2", 2))
  assert.throws(() => bitwise("left", BigInt(1), BigInt(1025)))
})
test("measurement, temperature and storage conversion", () => {
  near(convertUnit(1, UNIT_SETS.length, "mi", "km"), 1.609344)
  near(convertUnit(32, UNIT_SETS.temperature, "F", "C", true), 0)
  near(convertUnit(-459.67, UNIT_SETS.temperature, "F", "K", true), 0)
  assert.throws(() => convertUnit(-300, UNIT_SETS.temperature, "C", "K", true))
  assert.equal(convertUnit(1, STORAGE_UNITS, "GiB", "MiB"), 1024)
  near(convertUnit(1, STORAGE_UNITS, "GB", "B"), 1e9)
  assert.ok(convertUnit(1, STORAGE_UNITS, "bit", "TiB") > 0)
})
test("finance formulas and zero rates", () => {
  const c = compound(1000, 5, 2, 1, 100)
  near(c.balance, 1307.5)
  near(c.invested, 1200)
  near(compound(1000, 0, 2, 12, 10).balance, 1240)
  const l = loan(1200, 0, 12)
  assert.equal(l.payment, 100)
  assert.equal(l.interest, 0)
  near(loan(100000, 6, 360).payment, 599.550525, 1e-5)
  assert.throws(() => loan(1000, -1, 12))
})
test("UTC dates include leap days and reject invalid dates", () => {
  assert.equal(dateDifference("2024-02-28T12:00", "2024-03-01T12:00"), 2880)
  assert.equal(shiftDate("2024-02-28T12:00", 1440), "2024-02-29T12:00")
  assert.equal(dateDifference("2024-03-01T12:00", "2024-02-28T12:00"), -2880)
  assert.throws(() => utcDate("2023-02-29T12:00"))
  assert.throws(() => shiftDate("2024-01-01T00:00", .5))
})
