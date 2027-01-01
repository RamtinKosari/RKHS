"use client"

import { Check } from "lucide-react"
import { plannerColors } from "@/lib/planner"
import { cn } from "@/lib/utils"

export default function PlannerColorPicker({ value, onChange, allowAuto = false }: {
  value: string | null; onChange: (value: string | null) => void; allowAuto?: boolean
}) {
  return <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Color">
    {allowAuto && <button type="button" aria-pressed={!value} onClick={() => onChange(null)}
      className={cn("rounded-md border px-2 py-1 text-xs", !value && "border-primary bg-muted")}>Auto</button>}
    {plannerColors.map(c => <button key={c.value} type="button" aria-label={c.name} title={c.name}
      aria-pressed={value === c.value} onClick={() => onChange(c.value)}
      style={{ backgroundColor: c.value }} className={cn("flex size-6 items-center justify-center rounded-full text-white",
        value === c.value && "ring-2 ring-ring ring-offset-2 ring-offset-background")}>
      {value === c.value && <Check className="size-3.5" />}
    </button>)}
  </div>
}
