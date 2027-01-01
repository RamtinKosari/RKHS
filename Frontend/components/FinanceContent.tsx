"use client"

import { useCallback, useEffect, useState } from "react"
import { ArrowDownLeft, ArrowUpRight, CircleDollarSign, CreditCard, Pencil, Plus, Repeat, Target, Trash2, Wallet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import { dayKey } from "@/lib/planner"
import { studioApi } from "@/lib/studio-api"
import { money, type Budget, type Finance, type FinanceRecord, type Recurring, type Upcoming } from "@/lib/finance"

type Collection = "transactions" | "budgets" | "recurring"
type Edit = { collection: Collection; record?: FinanceRecord | Budget | Recurring }
const sections = ["Overview", "Transactions", "Budgets", "Recurring"] as const
const categories = ["Housing", "Food", "Transport", "Utilities", "Health", "Education", "Entertainment", "Salary", "Other"]

export default function FinanceContent() {
  const [data, setData] = useState<Finance | null>(null)
  const [upcoming, setUpcoming] = useState<Upcoming[]>([])
  const [section, setSection] = useState<(typeof sections)[number]>("Overview")
  const [month, setMonth] = useState(() => dayKey(new Date()).slice(0, 7))
  const [edit, setEdit] = useState<Edit | null>(null)
  const [error, setError] = useState("")
  const [currency, setCurrency] = useState("USD")
  const [currencyOpen, setCurrencyOpen] = useState(false)
  const [currencyError, setCurrencyError] = useState("")
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision(n => n + 1), [])
  useEffect(() => {
    let alive = true
    studioApi<Finance>("finance").then(d => { if (alive) { setData(d); setError("") } })
      .catch(e => { if (alive) setError(e.message) })
    studioApi<{ upcoming: Upcoming[] }>(`finance/upcoming?start=${dayKey(new Date())}&end=${dayKey(new Date(Date.now() + 45 * 86400000))}`)
      .then(d => { if (alive) setUpcoming(d.upcoming) }).catch(() => {})
    return () => { alive = false }
  }, [revision])
  async function act(fn: () => Promise<unknown>) {
    try { await fn(); refresh() } catch (e) { setError(e instanceof Error ? e.message : "Action failed") }
  }
  function remove(collection: Collection, id: string) {
    if (window.confirm("Delete this record?")) void act(() => studioApi(`finance/${collection}/${id}`, "DELETE"))
  }
  const records = data?.transactions.filter(t => t.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date)) ?? []
  const income = records.filter(r => r.kind === "income").reduce((n, r) => n + r.cents, 0)
  const expenses = records.filter(r => r.kind === "expense").reduce((n, r) => n + r.cents, 0)
  const currencyCode = data?.currency ?? "USD"
  const fmt = (n: number) => money(n, currencyCode)
  const budgets = data?.budgets.filter(b => b.month === month) ?? []
  const spent = (category: string) => records.filter(r => r.kind === "expense" && r.category.toLowerCase() === category.toLowerCase()).reduce((n, r) => n + r.cents, 0)
  const categoryNames = new Map<string, string>()
  records.filter(r => r.kind === "expense").forEach(r => categoryNames.set(r.category.toLowerCase(), r.category))
  const breakdown = [...categoryNames.values()].map(category => ({ category, amount: spent(category) })).sort((a, b) => b.amount - a.amount)
  const daysInMonth = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()
  const bars = Array.from({ length: daysInMonth }, (_, i) => {
    const day = `${month}-${String(i + 1).padStart(2, "0")}`
    return { day, value: records.filter(r => r.date === day && r.kind === "expense").reduce((n, r) => n + r.cents, 0) }
  })
  const max = Math.max(1, ...bars.map(b => b.value))
  const actions = (collection: Collection, id: string, record: FinanceRecord | Budget | Recurring) => <div className="flex gap-1">
    <Button size="icon-sm" variant="ghost" aria-label="Edit" onClick={() => setEdit({ collection, record })}><Pencil /></Button>
    <Button size="icon-sm" variant="ghost" aria-label="Delete" onClick={() => remove(collection, id)}><Trash2 /></Button>
  </div>
  return <section className="mx-auto max-w-[1400px] space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="flex items-center gap-2 text-2xl font-semibold"><Wallet className="size-6" /> Personal Finance</h2>
        <p className="text-sm text-muted-foreground">Track income, spending, budgets and recurring payments locally.</p></div>
      <div className="flex gap-2"><Button variant="outline" onClick={() => { setCurrency(currencyCode); setCurrencyError(""); setCurrencyOpen(true) }}>{currencyCode}</Button>
        <Button onClick={() => setEdit({ collection: section === "Budgets" ? "budgets" : section === "Recurring" ? "recurring" : "transactions" })}><Plus /> Add {section === "Budgets" ? "budget" : section === "Recurring" ? "payment" : "transaction"}</Button></div>
    </div>
    <div className="flex flex-wrap gap-1 rounded-xl border bg-muted/40 p-1">{sections.map(s => <Button key={s} variant={s === section ? "secondary" : "ghost"} onClick={() => setSection(s)}>{s}</Button>)}</div>
    <label className="flex items-center gap-3 text-sm">Month <Input className="w-44" type="month" value={month} onChange={e => { if (e.target.value) setMonth(e.target.value) }} /></label>
    {error && <div role="alert" className="rounded-lg border border-destructive/30 p-3 text-sm text-destructive">{error} <Button variant="ghost" onClick={refresh}>Retry</Button></div>}
    {!data && !error && <p className="text-sm text-muted-foreground">Loading finance…</p>}
    {data && section === "Overview" && <>
      <div className="grid gap-3 sm:grid-cols-3">{[
        { label: "Income", value: income, icon: ArrowDownLeft, style: "text-emerald-500" },
        { label: "Expenses", value: expenses, icon: ArrowUpRight, style: "text-rose-500" },
        { label: "Net balance", value: income - expenses, icon: CircleDollarSign, style: "text-primary" },
      ].map(c => <div key={c.label} className="rounded-xl border bg-card p-4"><div className="flex items-center gap-2 text-sm text-muted-foreground"><c.icon className={cn("size-4", c.style)} />{c.label}</div><div className="mt-2 text-2xl font-semibold tabular-nums">{fmt(c.value)}</div></div>)}</div>
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="rounded-xl border bg-card p-4"><h3 className="font-semibold">Daily spending</h3>
          <div className="mt-4 flex h-48 items-end gap-1">{bars.map(b => <div key={b.day} title={`${b.day}: ${fmt(b.value)}`} className="flex h-full flex-1 items-end"><div className="w-full rounded-t-sm bg-primary/75" style={{ height: `${Math.max(1, b.value / max * 100)}%` }} /></div>)}</div>
          <div className="mt-2 flex justify-between text-xs text-muted-foreground"><span>1</span><span>{daysInMonth}</span></div>
        </div>
        <div className="space-y-3 rounded-xl border bg-card p-4"><h3 className="font-semibold">Spending by category</h3>
          {breakdown.length ? breakdown.map(b => <div key={b.category}><div className="flex justify-between gap-2 text-sm"><span>{b.category}</span><span>{fmt(b.amount)}</span></div>
            <div className="mt-1 h-2 rounded-full bg-muted"><div className="h-full rounded-full bg-primary/70" style={{ width: `${b.amount / expenses * 100}%` }} /></div></div>) : <p className="text-sm text-muted-foreground">No expenses this month.</p>}
        </div>
      </div>
      <div className="rounded-xl border bg-card p-4"><h3 className="mb-3 flex items-center gap-2 font-semibold"><Repeat className="size-4" /> Upcoming payments</h3>
        <UpcomingList entries={upcoming} fmt={fmt} onPay={u => void act(() => studioApi(`finance/recurring/${u.template.id}/pay`, "POST", { date: u.date }))} /></div>
    </>}
    {data && section === "Transactions" && <div className="divide-y rounded-xl border bg-card">
      {!records.length && <p className="p-4 text-sm text-muted-foreground">No transactions this month.</p>}
      {records.map(r => <div key={r.id} className="flex items-center gap-3 p-3"><CreditCard className="size-4 text-muted-foreground" />
        <div className="min-w-0 flex-1"><div className="font-medium">{r.title}</div><div className="text-xs text-muted-foreground">{r.date} · {r.category}</div></div>
        <span className={r.kind === "income" ? "text-emerald-500" : "text-rose-500"}>{r.kind === "income" ? "+" : "−"}{fmt(r.cents)}</span>
        {actions("transactions", r.id, r)}</div>)}
    </div>}
    {data && section === "Budgets" && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {!budgets.length && <p className="text-sm text-muted-foreground">No budgets for this month.</p>}
      {budgets.map(b => { const used = spent(b.category); return <div key={b.id} className="rounded-xl border bg-card p-4">
        <div className="flex items-center justify-between"><h3 className="flex items-center gap-2 font-semibold"><Target className="size-4" />{b.category}</h3>{actions("budgets", b.id, b)}</div>
        <p className="mt-2 text-sm">{fmt(used)} / {fmt(b.cents)}</p><div className="mt-2 h-2 rounded-full bg-muted"><div className={cn("h-full rounded-full", used > b.cents ? "bg-rose-500" : "bg-emerald-500")} style={{ width: `${Math.min(100, used / b.cents * 100)}%` }} /></div>
      </div> })}</div>}
    {data && section === "Recurring" && <div className="space-y-4">
      <div className="divide-y rounded-xl border bg-card">{!data.recurring.length && <p className="p-4 text-sm text-muted-foreground">No recurring payments yet.</p>}
        {data.recurring.map(r => <div key={r.id} className="flex items-center gap-3 p-3"><Repeat className="size-4" />
          <div className="flex-1"><div className="font-medium">{r.title}</div><div className="text-xs text-muted-foreground">{r.repeat} · from {r.date} · {r.enabled ? "Active" : "Paused"}</div></div>
          <span>{fmt(r.cents)}</span><Button variant="outline" size="sm" onClick={() => setEdit({ collection: "recurring", record: r })}>Edit</Button>
          <Button variant="ghost" size="icon-sm" aria-label="Delete recurring payment" onClick={() => remove("recurring", r.id)}><Trash2 /></Button></div>)}</div>
      <div className="rounded-xl border bg-card p-4"><h3 className="mb-3 font-semibold">Next 45 days</h3><UpcomingList entries={upcoming} fmt={fmt} onPay={u => void act(() => studioApi(`finance/recurring/${u.template.id}/pay`, "POST", { date: u.date }))} /></div>
    </div>}
    {edit && <FinanceEditor key={edit.collection + (edit.record?.id ?? "new")} edit={edit} month={month} onClose={() => setEdit(null)} onSave={async body => {
      await studioApi(`finance/${edit.collection}${edit.record ? "/" + edit.record.id : ""}`, edit.record ? "PUT" : "POST", body)
      setEdit(null); refresh()
    }} />}
    <Dialog open={currencyOpen} onOpenChange={setCurrencyOpen}><DialogContent><DialogHeader><DialogTitle>Workspace currency</DialogTitle><DialogDescription>Set a three-letter currency before adding records. Existing amounts retain their currency.</DialogDescription></DialogHeader>
      <Input value={currency} maxLength={3} onChange={e => setCurrency(e.target.value.toUpperCase())} placeholder="USD" />
      {currencyError && <p role="alert" className="text-sm text-destructive">{currencyError}</p>}
      <DialogFooter><Button onClick={async () => {
        try { await studioApi("finance/currency", "PUT", { currency }); setCurrencyOpen(false); refresh() }
        catch (e) { setCurrencyError(e instanceof Error ? e.message : "Could not save currency") }
      }}>Save currency</Button></DialogFooter></DialogContent></Dialog>
  </section>
}

function UpcomingList({ entries, fmt, onPay }: { entries: Upcoming[]; fmt: (n: number) => string; onPay: (u: Upcoming) => void }) {
  if (!entries.length) return <p className="text-sm text-muted-foreground">No upcoming payments.</p>
  return <div className="divide-y">{entries.map(u => <div key={u.template.id + u.date} className="flex items-center gap-2 py-2 text-sm">
    <span className="flex-1">{u.template.title} <span className="text-muted-foreground">· {u.date}</span></span><span>{fmt(u.template.cents)}</span>
    <Button size="sm" variant="outline" disabled={u.paid} onClick={() => onPay(u)}>{u.paid ? "Recorded" : "Record"}</Button>
  </div>)}</div>
}

function FinanceEditor({ edit, month, onClose, onSave }: { edit: Edit; month: string; onClose: () => void; onSave: (body: unknown) => Promise<void> }) {
  const r = edit.record
  const payment = r && "title" in r ? r : undefined
  const repeat = r && "repeat" in r ? r : undefined
  const [title, setTitle] = useState(payment?.title ?? "")
  const [category, setCategory] = useState(r?.category ?? "")
  const [amount, setAmount] = useState(r ? (r.cents / 100).toFixed(2) : "")
  const [kind, setKind] = useState<"income" | "expense">(payment?.kind ?? "expense")
  const [date, setDate] = useState(payment?.date ?? dayKey(new Date()))
  const [budgetMonth, setBudgetMonth] = useState(r && "month" in r ? r.month : month)
  const [frequency, setFrequency] = useState<Recurring["repeat"]>(repeat?.repeat ?? "monthly")
  const [until, setUntil] = useState(repeat?.until ?? "")
  const [enabled, setEnabled] = useState(repeat?.enabled ?? true)
  const [note, setNote] = useState(payment?.note ?? "")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const budget = edit.collection === "budgets"
  const recurring = edit.collection === "recurring"
  return <Dialog open onOpenChange={o => { if (!o && !busy) onClose() }}><DialogContent className="max-h-[90dvh] overflow-y-auto">
    <DialogHeader><DialogTitle>{r ? "Edit" : "Add"} {budget ? "budget" : recurring ? "recurring payment" : "transaction"}</DialogTitle><DialogDescription>Amounts use two decimal places.</DialogDescription></DialogHeader>
    <form className="space-y-3" onSubmit={async e => {
      e.preventDefault(); setBusy(true); setError("")
      try { await onSave({ title, category, amount, kind, date, month: budgetMonth, repeat: frequency, until: until || null, enabled, note }) }
      catch (err) { setError(err instanceof Error ? err.message : "Could not save"); setBusy(false) }
    }}>
      {!budget && <label className="grid gap-1 text-sm">Title<Input required maxLength={200} value={title} onChange={e => setTitle(e.target.value)} /></label>}
      {!budget && <label className="grid gap-1 text-sm">Type<Select value={kind} onValueChange={v => setKind(v as typeof kind)}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="expense">Expense</SelectItem><SelectItem value="income">Income</SelectItem></SelectContent></Select></label>}
      <label className="grid gap-1 text-sm">Category<Input required list="finance-categories" value={category} maxLength={200} onChange={e => setCategory(e.target.value)} />
        <datalist id="finance-categories">{categories.map(c => <option key={c} value={c} />)}</datalist></label>
      <label className="grid gap-1 text-sm">Amount<Input required type="number" min="0.01" step="0.01" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      {budget ? <label className="grid gap-1 text-sm">Month<Input required type="month" value={budgetMonth} onChange={e => setBudgetMonth(e.target.value)} /></label> :
        <label className="grid gap-1 text-sm">{recurring ? "First payment" : "Date"}<Input required type="date" value={date} onChange={e => setDate(e.target.value)} /></label>}
      {recurring && <><label className="grid gap-1 text-sm">Repeat<Select value={frequency} onValueChange={v => setFrequency(v as Recurring["repeat"])}><SelectTrigger className="w-full"><SelectValue /></SelectTrigger><SelectContent>
        {["weekly", "monthly", "yearly"].map(v => <SelectItem key={v} value={v}>{v}</SelectItem>)}</SelectContent></Select></label>
        <label className="grid gap-1 text-sm">End date (optional)<Input type="date" value={until} onChange={e => setUntil(e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /> Active</label></>}
      {!budget && <label className="grid gap-1 text-sm">Note<Input value={note} maxLength={2000} onChange={e => setNote(e.target.value)} /></label>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter><Button disabled={busy} type="submit">Save</Button></DialogFooter>
    </form>
  </DialogContent></Dialog>
}
