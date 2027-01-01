"use client"

import * as React from "react"
import { GripVertical } from "lucide-react"
import { Group, Panel, Separator } from "react-resizable-panels"
import { cn } from "@/lib/utils"

function ResizablePanelGroup({ className, ...props }: React.ComponentProps<typeof Group>) {
  return <Group data-slot="resizable-panel-group" className={cn("flex h-full w-full", className)} {...props} />
}
function ResizablePanel(props: React.ComponentProps<typeof Panel>) {
  return <Panel data-slot="resizable-panel" {...props} />
}
function ResizableHandle({ withHandle = false, className, ...props }: React.ComponentProps<typeof Separator> & { withHandle?: boolean }) {
  return <Separator data-slot="resizable-handle" className={cn(
    "group/handle relative z-10 flex w-px shrink-0 cursor-col-resize items-center justify-center bg-border outline-none transition-colors hover:bg-sky-500 focus-visible:bg-sky-500 data-[separator=active]:bg-sky-500", className
  )} {...props}>
    {withHandle && <span className="pointer-events-none absolute flex h-8 w-4 items-center justify-center rounded-full border bg-background text-muted-foreground opacity-0 shadow-sm transition-opacity group-hover/handle:opacity-100 group-focus-visible/handle:opacity-100 group-data-[separator=active]/handle:opacity-100">
      <GripVertical className="size-3" />
    </span>}
  </Separator>
}
export { ResizablePanelGroup, ResizablePanel, ResizableHandle }
