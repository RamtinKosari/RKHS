export type CalculatorGroup = "math" | "convert" | "finance" | "time"
export const CALCULATOR_GROUPS: Record<CalculatorGroup, { name: string; description: string }> = {
  math: { name: "Math calculators", description: "Evaluate expressions, percentages and number bases." },
  convert: { name: "Unit converters", description: "Convert measurements and digital storage sizes." },
  finance: { name: "Financial calculators", description: "Estimate compound growth and loan payments." },
  time: { name: "Date and time", description: "Calculate durations and add or subtract time." },
}
export const CALCULATORS = [
  { id: "expression", name: "Basic and scientific", group: "math", description: "Evaluate arithmetic and scientific expressions." },
  { id: "percent", name: "Percentage calculator", group: "math", description: "Calculate percentages, changes and differences." },
  { id: "base", name: "Number base converter", group: "math", description: "Convert integers and perform bitwise operations." },
  { id: "units", name: "Measurement converter", group: "convert", description: "Convert length, mass, area, volume, speed and temperature." },
  { id: "storage", name: "Storage converter", group: "convert", description: "Convert bits, bytes and decimal or binary storage units." },
  { id: "compound", name: "Compound interest", group: "finance", description: "Estimate growth with regular compounding and contributions." },
  { id: "loan", name: "Loan payment", group: "finance", description: "Estimate fixed monthly payments and total interest." },
  { id: "date", name: "Date and duration", group: "time", description: "Find the difference between dates or shift a date." },
] as const
export type CalculatorId = typeof CALCULATORS[number]["id"]

export function evaluateExpression(source: string, angle: "degrees" | "radians" = "degrees", ans = 0) {
  if (!source.trim() || source.length > 500) throw new Error("Enter an expression of up to 500 characters.")
  const tokens: string[] = []
  const pattern = /\s+|(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[a-z]+|[+\-*/^()%!]/iy
  let position = 0
  while (position < source.length) {
    pattern.lastIndex = position
    const match = pattern.exec(source)
    if (!match) throw new Error("Unexpected character at position " + (position + 1) + ".")
    position = pattern.lastIndex
    if (!/^\s+$/.test(match[0])) tokens.push(match[0].toLowerCase())
    if (tokens.length > 200) throw new Error("Use at most 200 expression tokens.")
  }
  let index = 0
  const peek = () => tokens[index]
  const take = (token: string) => { if (peek() === token) { index++; return true } return false }
  const finite = (n: number) => {
    if (!Number.isFinite(n)) throw new Error("The result is outside the real finite number range.")
    return n
  }
  const toRad = (x: number) => angle === "degrees" ? x * Math.PI / 180 : x
  const fromRad = (x: number) => angle === "degrees" ? x * 180 / Math.PI : x
  function trig(kind: "sin" | "cos" | "tan", x: number) {
    const quarters = x / (angle === "degrees" ? 90 : Math.PI / 2)
    if (Number.isSafeInteger(quarters)) {
      const quadrant = ((quarters % 4) + 4) % 4
      if (kind === "sin") return [0, 1, 0, -1][quadrant]
      if (kind === "cos") return [1, 0, -1, 0][quadrant]
      if (quadrant % 2) throw new Error("Tangent is undefined at this angle.")
      return 0
    }
    return Math[kind](toRad(x))
  }
  const functions: Record<string, (x: number) => number> = {
    sin: (x) => trig("sin", x), cos: (x) => trig("cos", x), tan: (x) => trig("tan", x),
    asin: (x) => fromRad(Math.asin(x)), acos: (x) => fromRad(Math.acos(x)), atan: (x) => fromRad(Math.atan(x)),
    sqrt: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10, exp: Math.exp,
    floor: Math.floor, ceil: Math.ceil, round: Math.round,
  }
  function primary(): number {
    const token = tokens[index++]
    if (token === "(") {
      const value = sum()
      if (!take(")")) throw new Error("Missing closing parenthesis.")
      return value
    }
    if (token && /^(?:\d|\.)/.test(token)) return finite(Number(token))
    if (token === "pi") return Math.PI
    if (token === "e") return Math.E
    if (token === "ans") return finite(ans)
    if (token && Object.prototype.hasOwnProperty.call(functions, token)) {
      if (!take("(")) throw new Error("Use parentheses after " + token + ".")
      const value = sum()
      if (!take(")")) throw new Error("Missing closing parenthesis.")
      return finite(functions[token](value))
    }
    throw new Error("Expected a number, constant or function.")
  }
  function postfix(): number {
    let value = primary()
    while (peek() === "!" || peek() === "%") {
      if (take("%")) { value /= 100; continue }
      take("!")
      if (!Number.isInteger(value) || value < 0 || value > 170) throw new Error("Factorial requires an integer from 0 to 170.")
      let product = 1
      for (let n = 2; n <= value; n++) product *= n
      value = finite(product)
    }
    return value
  }
  function power(): number { const value = postfix(); return take("^") ? finite(value ** unary()) : value }
  function unary(): number { return take("+") ? unary() : take("-") ? -unary() : power() }
  function product(): number {
    let value = unary()
    while (peek() === "*" || peek() === "/") {
      const op = tokens[index++], right = unary()
      value = finite(op === "*" ? value * right : value / right)
    }
    return value
  }
  function sum(): number {
    let value = product()
    while (peek() === "+" || peek() === "-") {
      const op = tokens[index++], right = product()
      value = finite(op === "+" ? value + right : value - right)
    }
    return value
  }
  const result = sum()
  if (index !== tokens.length) throw new Error("Unexpected token: " + peek() + ". Use * for multiplication.")
  return finite(result)
}

export function percentage(mode: "of" | "ratio" | "change" | "difference", a: number, b: number) {
  if (![a, b].every(Number.isFinite)) throw new Error("Enter two finite numbers.")
  const denominator = mode === "ratio" ? b : mode === "change" ? a : (Math.abs(a) + Math.abs(b)) / 2
  if (mode !== "of" && denominator === 0) throw new Error("The denominator cannot be zero.")
  const result = mode === "of" ? a * b / 100 : mode === "ratio" ? a / b * 100
    : mode === "change" ? (b - a) / a * 100 : Math.abs(b - a) / denominator * 100
  if (!Number.isFinite(result)) throw new Error("Result is outside the supported range.")
  return result
}

export type NumberBase = 2 | 8 | 10 | 16
export function parseInteger(text: string, base: NumberBase) {
  let value = text.trim().toLowerCase(), negative = false
  if (value.startsWith("-") || value.startsWith("+")) { negative = value[0] === "-"; value = value.slice(1) }
  const prefix = base === 2 ? "0b" : base === 8 ? "0o" : base === 16 ? "0x" : ""
  if (prefix && value.startsWith(prefix)) value = value.slice(2)
  const pattern = base === 2 ? /^[01]+$/ : base === 8 ? /^[0-7]+$/ : base === 10 ? /^\d+$/ : /^[0-9a-f]+$/
  if (!value || value.length > 256 || !pattern.test(value)) throw new Error("Enter up to 256 valid digits for the selected base.")
  const n = BigInt((base === 10 ? "" : prefix) + value)
  return negative ? -n : n
}
export function bitwise(op: "and" | "or" | "xor" | "not" | "left" | "right", a: bigint, b: bigint) {
  if ((op === "left" || op === "right") && (b < BigInt(0) || b > BigInt(1024))) throw new Error("Shift by 0 to 1,024 bits.")
  return op === "and" ? a & b : op === "or" ? a | b : op === "xor" ? a ^ b : op === "not" ? ~a
    : op === "left" ? a << b : a >> b
}

type Units = Record<string, { label: string; factor: number }>
export const UNIT_SETS: Record<string, Units> = {
  length: { m: { label: "Meters", factor: 1 }, km: { label: "Kilometers", factor: 1000 }, cm: { label: "Centimeters", factor: .01 },
    mm: { label: "Millimeters", factor: .001 }, in: { label: "Inches", factor: .0254 }, ft: { label: "Feet", factor: .3048 },
    yd: { label: "Yards", factor: .9144 }, mi: { label: "Miles", factor: 1609.344 } },
  mass: { kg: { label: "Kilograms", factor: 1 }, g: { label: "Grams", factor: .001 }, mg: { label: "Milligrams", factor: .000001 },
    lb: { label: "Pounds", factor: .45359237 }, oz: { label: "Ounces", factor: .028349523125 }, t: { label: "Metric tonnes", factor: 1000 } },
  area: { m2: { label: "Square meters", factor: 1 }, km2: { label: "Square kilometers", factor: 1e6 }, ft2: { label: "Square feet", factor: .09290304 },
    acre: { label: "Acres", factor: 4046.8564224 }, ha: { label: "Hectares", factor: 10000 } },
  volume: { l: { label: "Liters", factor: 1 }, ml: { label: "Milliliters", factor: .001 }, m3: { label: "Cubic meters", factor: 1000 },
    gal: { label: "US gallons", factor: 3.785411784 }, cup: { label: "US cups", factor: .2365882365 } },
  speed: { ms: { label: "Meters per second", factor: 1 }, kmh: { label: "Kilometers per hour", factor: 1 / 3.6 },
    mph: { label: "Miles per hour", factor: .44704 }, knot: { label: "Knots", factor: 1852 / 3600 } },
  temperature: { C: { label: "Celsius", factor: 1 }, F: { label: "Fahrenheit", factor: 1 }, K: { label: "Kelvin", factor: 1 } },
  time: { s: { label: "Seconds", factor: 1 }, ms: { label: "Milliseconds", factor: .001 }, min: { label: "Minutes", factor: 60 },
    h: { label: "Hours", factor: 3600 }, d: { label: "Days", factor: 86400 }, wk: { label: "Weeks", factor: 604800 } },
}
export const STORAGE_UNITS: Units = {
  bit: { label: "Bits", factor: .125 }, B: { label: "Bytes", factor: 1 },
  kB: { label: "Kilobytes (kB)", factor: 1e3 }, MB: { label: "Megabytes (MB)", factor: 1e6 },
  GB: { label: "Gigabytes (GB)", factor: 1e9 }, TB: { label: "Terabytes (TB)", factor: 1e12 },
  KiB: { label: "Kibibytes (KiB)", factor: 1024 }, MiB: { label: "Mebibytes (MiB)", factor: 1024 ** 2 },
  GiB: { label: "Gibibytes (GiB)", factor: 1024 ** 3 }, TiB: { label: "Tebibytes (TiB)", factor: 1024 ** 4 },
}
export function convertUnit(value: number, set: Units, from: string, to: string, temperature = false) {
  if (!Number.isFinite(value) || !set[from] || !set[to]) throw new Error("Choose valid units and a finite value.")
  let result: number
  if (temperature) {
    let c = from === "F" ? (value - 32) * 5 / 9 : from === "K" ? value - 273.15 : value
    if (c < -273.15 - 1e-10) throw new Error("Temperature is below absolute zero.")
    c = Math.max(c, -273.15)
    result = to === "F" ? c * 9 / 5 + 32 : to === "K" ? c + 273.15 : c
  } else result = value * set[from].factor / set[to].factor
  if (!Number.isFinite(result)) throw new Error("Conversion exceeds the supported range.")
  return Object.is(result, -0) ? 0 : result
}

export function compound(principal: number, annualRate: number, years: number, periods: number, contribution: number) {
  if (![principal, annualRate, years, periods, contribution].every(Number.isFinite) || principal < 0 || annualRate < 0 ||
    annualRate > 1000 || years < 0 || years > 100 || !Number.isInteger(periods) || periods < 1 || periods > 365 || contribution < 0)
    throw new Error("Enter nonnegative amounts, a rate up to 1,000% and a term up to 100 years.")
  const n = years * periods
  if (!Number.isInteger(n)) throw new Error("The term must contain a whole number of compounding periods.")
  const rate = annualRate / 100 / periods, growth = Math.exp(n * Math.log1p(rate))
  const balance = principal * growth + contribution * (rate ? Math.expm1(n * Math.log1p(rate)) / rate : n)
  const invested = principal + contribution * n
  if (!Number.isFinite(balance) || !Number.isFinite(invested)) throw new Error("Result exceeds the supported range.")
  return { balance, invested, interest: balance - invested }
}
export function loan(principal: number, annualRate: number, months: number) {
  if (![principal, annualRate, months].every(Number.isFinite) || principal <= 0 || annualRate < 0 || annualRate > 1000 ||
    !Number.isInteger(months) || months < 1 || months > 600) throw new Error("Enter a positive loan, valid rate and 1–600 months.")
  const rate = annualRate / 1200
  const payment = rate ? principal * rate / -Math.expm1(-months * Math.log1p(rate)) : principal / months
  const total = payment * months
  if (!Number.isFinite(total)) throw new Error("Result exceeds the supported range.")
  return { payment, total, interest: total - principal }
}
export function utcDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error("Enter a UTC date and time.")
  const date = new Date(value + "Z")
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1 || date.toISOString().slice(0, 16) !== value) throw new Error("Invalid UTC date and time.")
  return date
}
export function shiftDate(value: string, minutes: number) {
  if (!Number.isSafeInteger(minutes) || Math.abs(minutes) > 52_560_000) throw new Error("Shift by at most 100 years of minutes.")
  const date = new Date(utcDate(value).getTime() + minutes * 60_000)
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1 || date.getUTCFullYear() > 9999) throw new Error("Date is outside the supported range.")
  return date.toISOString().slice(0, 16)
}
export function dateDifference(start: string, end: string) {
  return (utcDate(end).getTime() - utcDate(start).getTime()) / 60_000
}
