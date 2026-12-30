"use client"

import { useRef, useState, type ReactNode } from "react"
import { Clipboard, Delete, Equal } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  CALCULATORS, CALCULATOR_GROUPS, STORAGE_UNITS, UNIT_SETS, bitwise, compound, convertUnit, dateDifference,
  evaluateExpression, loan, parseInteger, percentage, shiftDate, utcDate,
  type CalculatorGroup, type CalculatorId, type NumberBase,
} from "@/lib/calculators"

function message(error: unknown) { return error instanceof Error ? error.message : "Calculation failed." }
function numeric(value: string) {
  if (!value.trim() || !Number.isFinite(Number(value))) throw new Error("Enter a finite number.")
  return Number(value)
}
function display(value: number) {
  if (value !== 0 && (Math.abs(value) < 1e-8 || Math.abs(value) >= 1e15)) return value.toExponential(10).replace(/\.?0+e/, "e")
  return new Intl.NumberFormat("en-US", { maximumSignificantDigits: 12 }).format(Object.is(value, -0) ? 0 : value)
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block space-y-1 text-sm font-medium">{label}{children}</label>
}
function Value({ label, value, setValue, type = "text" }: {
  label: string; value: string; setValue: (v: string) => void; type?: string
}) {
  return <Field label={label}><Input type={type} value={value} onChange={(e) => setValue(e.target.value)}
    className="max-w-sm" /></Field>
}
function Select({ label, value, setValue, options }: {
  label: string; value: string; setValue: (v: string) => void; options: [string, string][]
}) {
  return <Field label={label}><select value={value} onChange={(e) => setValue(e.target.value)}
    className="block w-full max-w-sm rounded-md border bg-background p-2 text-sm">
    {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
  </select></Field>
}
function Result({ value }: { value: string }) {
  const [notice, setNotice] = useState("")
  return <div className="space-y-2 rounded-xl border p-4">
    <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">Result</h3>
      <Button size="sm" variant="outline" onClick={async () => {
        try { await navigator.clipboard.writeText(value); setNotice("Copied") } catch { setNotice("Clipboard unavailable. Select the result to copy it.") }
      }}><Clipboard /> Copy</Button></div>
    <pre className="overflow-auto whitespace-pre-wrap break-words font-mono text-sm">{value}</pre>
    {notice && <p role="status" className="text-xs text-zinc-500">{notice}</p>}
  </div>
}
function ErrorText({ error }: { error: string }) {
  return error ? <p role="alert" className="text-sm text-red-500">{error}</p> : null
}

function ExpressionTool() {
  const [expression, setExpression] = useState("")
  const [mode, setMode] = useState<"basic" | "scientific">("basic")
  const [angle, setAngle] = useState<"degrees" | "radians">("degrees")
  const [answer, setAnswer] = useState(0)
  const [history, setHistory] = useState<{ expression: string; result: number; angle: typeof angle }[]>([])
  const [error, setError] = useState("")
  const [hasResult, setHasResult] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  function insert(text: string, remove = false) {
    const field = input.current
    const start = field?.selectionStart ?? expression.length, end = field?.selectionEnd ?? start
    const from = remove && start === end ? Math.max(0, start - 1) : start
    const next = expression.slice(0, from) + text + expression.slice(end)
    if (next.length > 500) return
    setExpression(next); setHasResult(false); setError("")
    requestAnimationFrame(() => { field?.focus(); field?.setSelectionRange(from + text.length, from + text.length) })
  }
  function calculate() {
    try {
      const result = evaluateExpression(expression, angle, answer)
      setAnswer(result); setHasResult(true); setError("")
      setHistory((h) => [{ expression, result, angle }, ...h].slice(0, 20))
    } catch (e) { setError(message(e)); setHasResult(false) }
  }
  const keys = ["7", "8", "9", "/", "4", "5", "6", "*", "1", "2", "3", "-", "0", ".", "(", ")", "%", "ans", "^", "+"]
  return <div className="max-w-3xl space-y-4">
    <div className="flex flex-wrap gap-2">
      {(["basic", "scientific"] as const).map((m) => <Button key={m} size="sm" variant={mode === m ? "secondary" : "outline"}
        onClick={() => setMode(m)} className="capitalize">{m}</Button>)}
      {mode === "scientific" && <Select label="Angle" value={angle} setValue={(v) => setAngle(v as typeof angle)}
        options={[["degrees", "Degrees"], ["radians", "Radians"]]} />}
    </div>
    <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); calculate() }}>
      <Input ref={input} value={expression} maxLength={500} placeholder="Enter an expression, e.g. (12 + 8) / 4"
        aria-label="Expression" onChange={(e) => { setExpression(e.target.value); setHasResult(false); setError("") }} />
      <Button type="submit"><Equal /> Calculate</Button>
    </form>
    <div className="grid max-w-md grid-cols-4 gap-2">
      {keys.map((key) => <Button key={key} variant="outline" onClick={() => insert(key)}>{key}</Button>)}
      <Button variant="secondary" onClick={() => { setExpression(""); setHasResult(false); setError("") }}>Clear</Button>
      <Button variant="secondary" onClick={() => insert("", true)} aria-label="Backspace"><Delete /></Button>
    </div>
    {mode === "scientific" && <div className="flex flex-wrap gap-2">
      {["sin(", "cos(", "tan(", "asin(", "acos(", "atan(", "sqrt(", "ln(", "log(", "exp(", "abs(", "floor(", "ceil(", "round(", "pi", "e", "!"]
        .map((key) => <Button key={key} size="sm" variant="outline" onClick={() => insert(key)}>{key}</Button>)}
    </div>}
    <p className="text-xs text-zinc-500">Use * for multiplication, ^ for powers, % for percent and ans for the previous result. Functions take parentheses.</p>
    <ErrorText error={error} />{hasResult && <Result value={String(answer)} />}
    {history.length > 0 && <div className="space-y-2 rounded-xl border p-4">
      <div className="flex justify-between"><h3 className="font-semibold">History</h3>
        <Button size="sm" variant="ghost" onClick={() => setHistory([])}>Clear history</Button></div>
      {history.map((item, i) => <button key={i} className="block w-full rounded-md border p-2 text-left font-mono text-sm hover:bg-zinc-500/10"
        onClick={() => { setExpression(item.expression); setAnswer(item.result); setAngle(item.angle); setHasResult(true); setError("") }}>
        {item.expression} = {display(item.result)}</button>)}
    </div>}
  </div>
}

function PercentTool() {
  const [mode, setMode] = useState<"of" | "ratio" | "change" | "difference">("of")
  const [a, setA] = useState("20"), [b, setB] = useState("100")
  const [result, setResult] = useState(""), [error, setError] = useState("")
  const labels = mode === "of" ? ["Percentage", "Value"] : mode === "ratio" ? ["Part", "Whole"]
    : mode === "change" ? ["Original value", "New value"] : ["First value", "Second value"]
  return <div className="max-w-2xl space-y-4">
    <Select label="Calculation" value={mode} setValue={(v) => { setMode(v as typeof mode); setResult("") }}
      options={[["of", "What is A% of B?"], ["ratio", "A is what percent of B?"], ["change", "Percent change from A to B"], ["difference", "Percent difference"]]} />
    <div className="flex flex-wrap gap-3"><Value label={labels[0]} value={a} setValue={setA} /><Value label={labels[1]} value={b} setValue={setB} /></div>
    <Button onClick={() => {
      try { setResult(display(percentage(mode, numeric(a), numeric(b))) + (mode === "of" ? "" : "%")); setError("") }
      catch (e) { setResult(""); setError(message(e)) }
    }}>Calculate</Button>
    <ErrorText error={error} />{result && <Result value={result} />}
  </div>
}

function BaseTool() {
  const [base, setBase] = useState<NumberBase>(10)
  const [a, setA] = useState("42"), [b, setB] = useState("1")
  const [operation, setOperation] = useState<"convert" | "and" | "or" | "xor" | "not" | "left" | "right">("convert")
  const [result, setResult] = useState(""), [error, setError] = useState("")
  const bases: [string, string][] = [["2", "Binary"], ["8", "Octal"], ["10", "Decimal"], ["16", "Hexadecimal"]]
  return <div className="max-w-2xl space-y-4">
    <Select label="Input base" value={String(base)} setValue={(v) => setBase(Number(v) as NumberBase)} options={bases} />
    <Value label="Value A" value={a} setValue={setA} />
    <Select label="Operation" value={operation} setValue={(v) => setOperation(v as typeof operation)}
      options={[["convert", "Convert only"], ["and", "AND"], ["or", "OR"], ["xor", "XOR"], ["not", "NOT"], ["left", "Shift left"], ["right", "Shift right"]]} />
    {operation !== "convert" && operation !== "not" && <Value label="Value B (same base)" value={b} setValue={setB} />}
    <Button onClick={() => {
      try {
        const first = parseInteger(a, base)
        const n = operation === "convert" ? first : bitwise(operation, first, operation === "not" ? BigInt(0) : parseInteger(b, base))
        setResult(bases.map(([id, name]) => name + ": " + n.toString(Number(id))).join("\n")); setError("")
      } catch (e) { setResult(""); setError(message(e)) }
    }}>Calculate</Button>
    <p className="text-xs text-zinc-500">Integers use arbitrary precision. NOT and signed shifts use two’s-complement semantics.</p>
    <ErrorText error={error} />{result && <Result value={result} />}
  </div>
}

function UnitTool({ storage }: { storage: boolean }) {
  const [category, setCategory] = useState("length")
  const [value, setValue] = useState("1")
  const [from, setFrom] = useState(storage ? "B" : "m")
  const [to, setTo] = useState(storage ? "GiB" : "km")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  const units = storage ? STORAGE_UNITS : UNIT_SETS[category]
  const options = Object.entries(units).map(([id, unit]): [string, string] => [id, unit.label])
  function calculate() {
    try { setResult(display(convertUnit(numeric(value), units, from, to, !storage && category === "temperature")) + " " + to); setError("") }
    catch (e) { setResult(""); setError(message(e)) }
  }
  function swap() {
    try {
      const converted = convertUnit(numeric(value), units, from, to, !storage && category === "temperature")
      setValue(String(converted)); setError("")
    } catch { setError("Enter a valid value before swapping.") }
    setFrom(to); setTo(from); setResult("")
  }
  return <div className="max-w-3xl space-y-4">
    {!storage && <Select label="Measurement" value={category} setValue={(v) => {
      const keys = Object.keys(UNIT_SETS[v]); setCategory(v); setFrom(keys[0]); setTo(keys[1]); setResult(""); setError("")
    }} options={Object.keys(UNIT_SETS).map((v) => [v, v[0].toUpperCase() + v.slice(1)])} />}
    <Value label="Value" value={value} setValue={setValue} />
    <div className="flex flex-wrap items-end gap-3">
      <Select label="From" value={from} setValue={setFrom} options={options} />
      <Button variant="outline" onClick={swap}>Swap</Button>
      <Select label="To" value={to} setValue={setTo} options={options} />
    </div>
    <Button onClick={calculate}>Convert</Button>
    {storage && <p className="text-xs text-zinc-500">Decimal units use powers of 1,000. Binary units use powers of 1,024.</p>}
    <ErrorText error={error} />{result && <Result value={result} />}
  </div>
}

function FinanceTool({ isLoan }: { isLoan: boolean }) {
  const [principal, setPrincipal] = useState("10000")
  const [rate, setRate] = useState("5")
  const [term, setTerm] = useState(isLoan ? "60" : "10")
  const [periods, setPeriods] = useState("12")
  const [contribution, setContribution] = useState("0")
  const [currency, setCurrency] = useState("USD")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  const money = (n: number) => new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 2 }).format(n)
  function calculate() {
    try {
      const p = numeric(principal), r = numeric(rate), t = numeric(term)
      if (isLoan) {
        const x = loan(p, r, t)
        setResult("Monthly payment: " + money(x.payment) + "\nTotal paid: " + money(x.total) + "\nTotal interest: " + money(x.interest))
      } else {
        const x = compound(p, r, t, Number(periods), numeric(contribution))
        setResult("Final balance: " + money(x.balance) + "\nTotal contributed: " + money(x.invested) + "\nInterest: " + money(x.interest))
      }
      setError("")
    } catch (e) { setResult(""); setError(message(e)) }
  }
  return <div className="max-w-2xl space-y-4">
    <Select label="Display currency" value={currency} setValue={setCurrency}
      options={["USD", "EUR", "GBP", "CAD", "AUD", "JPY", "IRR", "INR"].map((c) => [c, c])} />
    <Value label={isLoan ? "Loan principal" : "Starting principal"} value={principal} setValue={setPrincipal} />
    <Value label="Annual interest rate (%)" value={rate} setValue={setRate} />
    <Value label={isLoan ? "Term in months" : "Term in years"} value={term} setValue={setTerm} />
    {!isLoan && <>
      <Select label="Compounding frequency" value={periods} setValue={setPeriods}
        options={[["1", "Annually"], ["4", "Quarterly"], ["12", "Monthly"], ["365", "Daily"]]} />
      <Value label="Contribution at end of each period" value={contribution} setValue={setContribution} />
    </>}
    <Button onClick={calculate}>Calculate</Button>
    <p className="text-xs text-zinc-500">{isLoan ? "Assumes a fixed annual rate and equal monthly payments. Fees and taxes are excluded."
      : "Assumes a constant nominal annual rate and end-of-period contributions. Currency changes the display only."} Estimates are for planning.</p>
    <ErrorText error={error} />{result && <Result value={result} />}
  </div>
}

function DateTool() {
  const [mode, setMode] = useState<"difference" | "shift">("difference")
  const [start, setStart] = useState("")
  const [end, setEnd] = useState("")
  const [amount, setAmount] = useState("1")
  const [unit, setUnit] = useState("1440")
  const [direction, setDirection] = useState("1")
  const [result, setResult] = useState("")
  const [error, setError] = useState("")
  function calculate() {
    try {
      if (mode === "difference") {
        const minutes = dateDifference(start, end), absolute = Math.abs(minutes)
        setResult((minutes < 0 ? "Negative duration\n" : "") + "Days: " + Math.floor(absolute / 1440)
          + "\nHours: " + Math.floor(absolute % 1440 / 60) + "\nMinutes: " + absolute % 60
          + "\nTotal hours: " + display(minutes / 60) + "\nTotal minutes: " + display(minutes))
      } else {
        const minutes = numeric(amount) * Number(unit) * Number(direction)
        setResult(shiftDate(start, minutes) + " UTC")
      }
      setError("")
    } catch (e) { setResult(""); setError(message(e)) }
  }
  function now(set: (v: string) => void) { set(new Date().toISOString().slice(0, 16)) }
  return <div className="max-w-2xl space-y-4">
    <div className="flex gap-2">{(["difference", "shift"] as const).map((m) =>
      <Button key={m} variant={mode === m ? "secondary" : "outline"} onClick={() => { setMode(m); setResult(""); setError("") }}>
        {m === "difference" ? "Date difference" : "Add or subtract"}</Button>)}</div>
    <p className="text-xs text-zinc-500">All dates and times are UTC. Durations use fixed-length days and weeks.</p>
    <Value label="Start (UTC)" value={start} setValue={setStart} type="datetime-local" />
    <Button size="sm" variant="outline" onClick={() => now(setStart)}>Set start to now</Button>
    {mode === "difference" ? <>
      <Value label="End (UTC)" value={end} setValue={setEnd} type="datetime-local" />
      <Button size="sm" variant="outline" onClick={() => now(setEnd)}>Set end to now</Button>
    </> : <>
      <Select label="Direction" value={direction} setValue={setDirection} options={[["1", "Add"], ["-1", "Subtract"]]} />
      <Value label="Amount" value={amount} setValue={setAmount} />
      <Select label="Unit" value={unit} setValue={setUnit} options={[["1", "Minutes"], ["60", "Hours"], ["1440", "Days"], ["10080", "Weeks"]]} />
    </>}
    <Button onClick={calculate}>Calculate</Button>
    <ErrorText error={error} />{result && <Result value={result} />}
  </div>
}

function CalculatorTool({ id }: { id: CalculatorId }) {
  if (id === "expression") return <ExpressionTool />
  if (id === "percent") return <PercentTool />
  if (id === "base") return <BaseTool />
  if (id === "units" || id === "storage") return <UnitTool storage={id === "storage"} />
  if (id === "compound" || id === "loan") return <FinanceTool isLoan={id === "loan"} />
  return <DateTool />
}

export default function CalculatorCollection({ group, selected, onSelect }: {
  group: CalculatorGroup; selected: CalculatorId; onSelect: (id: CalculatorId) => void
}) {
  const tools = CALCULATORS.filter((t) => t.group === group)
  return <div className="space-y-4">
    <Select label="Calculator" value={selected} setValue={(v) => onSelect(v as CalculatorId)}
      options={tools.map((t) => [t.id, t.name])} />
    <p className="text-sm text-zinc-500">{tools.find((t) => t.id === selected)?.description ?? CALCULATOR_GROUPS[group].description}</p>
    <CalculatorTool key={selected} id={selected} />
  </div>
}
