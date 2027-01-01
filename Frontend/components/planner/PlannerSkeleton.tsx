import { cn } from "@/lib/utils"

type View = "day" | "week" | "month" | "board" | "projects" | "study" | "stats"

function Bone({ className }: { className?: string }) {
  return <div className={cn("planner-skeleton-bone rounded-md", className)} />
}

function CardBone() {
  return <div className="space-y-2 rounded-lg border p-3">
    <Bone className="h-3 w-3/4" /><Bone className="h-2.5 w-1/2" />
  </div>
}

export default function PlannerSkeleton({ view }: { view: View }) {
  return <div role="status" aria-label="Loading planner view" className="planner-skeleton-enter">
    <span className="sr-only">Loading planner view</span>
    <div aria-hidden="true">
      {(view === "day" || view === "week") && <div className="overflow-x-auto rounded-xl border">
        <div className={cn("grid divide-x", view === "week" ? "min-w-[900px] grid-cols-7" : "grid-cols-1")}>
          {Array.from({ length: view === "week" ? 7 : 1 }, (_, i) => <div key={i} className="min-h-64">
            <div className="border-b bg-muted/40 p-3"><Bone className="h-4 w-24" /></div>
            <div className="space-y-3 p-2"><CardBone />{i % 2 === 0 && <CardBone />}</div>
          </div>)}
        </div>
      </div>}
      {view === "month" && <div className="overflow-x-auto rounded-xl border">
        <div className="grid min-w-[700px] grid-cols-7">
          {Array.from({ length: 7 }, (_, i) => <div key={i} className="border-b p-3"><Bone className="mx-auto h-3 w-9" /></div>)}
          {Array.from({ length: 42 }, (_, i) => <div key={i} className="min-h-28 space-y-3 border-r border-b p-2">
            <Bone className="size-5 rounded-full" />{i % 3 === 0 && <Bone className="h-5 w-full" />}
          </div>)}
        </div>
      </div>}
      {view === "board" && <div className="grid gap-3 md:grid-cols-3">
        {Array.from({ length: 3 }, (_, i) => <div key={i} className="min-h-48 space-y-3 rounded-xl border bg-muted/35 p-3">
          <Bone className="h-4 w-24" /><CardBone /><CardBone />
        </div>)}
      </div>}
      {view === "projects" && <div className="grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
        <div className="space-y-3 rounded-xl border p-3"><Bone className="h-4 w-24" /><CardBone /><CardBone /></div>
        <div className="space-y-3"><CardBone /><CardBone /><CardBone /></div>
      </div>}
      {view === "study" && <div className="grid gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }, (_, i) => <div key={i} className="space-y-4 rounded-xl border p-4">
          <Bone className="h-5 w-36" /><CardBone /><Bone className="h-8 w-2/3" />
        </div>)}
      </div>}
      {view === "stats" && <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }, (_, i) => <div key={i} className="space-y-3 rounded-xl border p-4">
            <Bone className="h-3 w-20" /><Bone className="h-7 w-24" />
          </div>)}
        </div>
        <div className="flex h-56 items-end justify-around gap-3 rounded-xl border p-5">
          {Array.from({ length: 7 }, (_, i) => <Bone key={i} className={cn("w-full max-w-16", ["h-1/3", "h-2/3", "h-1/2", "h-3/4", "h-2/5", "h-1/2", "h-1/4"][i])} />)}
        </div>
      </div>}
    </div>
  </div>
}
