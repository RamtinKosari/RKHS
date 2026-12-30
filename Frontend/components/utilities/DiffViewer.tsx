"use client"

import { useMemo, useState } from "react"
import { diffLines, diffWordsWithSpace } from "diff"
import { Button } from "@/components/ui/button"

export default function DiffViewer() {
  const [before, setBefore] = useState("")
  const [after, setAfter] = useState("")
  const [granularity, setGranularity] = useState<"lines" | "words">("lines")
  const [error, setError] = useState("")
  const [comparison, setComparison] = useState<{ before: string; after: string; granularity: "lines" | "words" } | null>(null)
  const changes = useMemo(() => comparison
    ? (comparison.granularity === "lines" ? diffLines(comparison.before, comparison.after, { maxEditLength: 1000, timeout: 500 })
      : diffWordsWithSpace(comparison.before, comparison.after, { maxEditLength: 1000, timeout: 500 }))
    : [], [comparison])
  const added = (changes ?? []).filter((c) => c.added).reduce((n, c) => n + (c.count ?? 0), 0)
  const removed = (changes ?? []).filter((c) => c.removed).reduce((n, c) => n + (c.count ?? 0), 0)
  return <section className="space-y-4">
    <div className="grid gap-3 md:grid-cols-2">
      {([["Original", before, setBefore], ["Changed", after, setAfter]] as const).map(([label, value, setter]) =>
        <label key={label} className="space-y-1 text-sm font-medium">{label}
          <textarea value={value} onChange={(e) => setter(e.target.value)} rows={10} spellCheck={false}
            className="block w-full rounded-lg border bg-transparent p-3 font-mono text-sm" />
        </label>)}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {(["lines", "words"] as const).map((g) => <Button key={g} size="sm" variant={granularity === g ? "secondary" : "outline"}
        onClick={() => setGranularity(g)}>By {g}</Button>)}
      <Button size="sm" onClick={() => {
        if (before.length + after.length > 200_000 || (granularity === "words" && before.length + after.length > 30_000)) {
          setError("Use up to 200,000 characters for lines or 30,000 for words."); return
        }
        setError(""); setComparison({ before, after, granularity })
      }}>Compare texts</Button>
      <Button size="sm" variant="ghost" onClick={() => { setBefore(after); setAfter(before); setComparison(null) }}>Swap</Button>
    </div>
    {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
    {comparison && !changes && <p role="alert" className="text-sm text-red-500">The comparison exceeded the time or edit limit. Try smaller inputs.</p>}
    {comparison && changes && <div className="space-y-2 rounded-xl border p-4">
      <p role="status" className="text-sm">{added} added · {removed} removed {comparison.granularity}</p>
      <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-100 p-3 text-sm dark:bg-zinc-900">
        {changes.map((change, i) => <span key={i} className={change.added ? "bg-emerald-500/20 text-emerald-800 dark:text-emerald-300" :
          change.removed ? "bg-red-500/20 text-red-800 line-through dark:text-red-300" : undefined}>{change.value}</span>)}
        {!changes.length && "No differences."}
      </pre>
    </div>}
  </section>
}
