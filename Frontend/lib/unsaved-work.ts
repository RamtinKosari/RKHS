"use client"

import { useEffect } from "react"

export function useUnsavedWork(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const beforeTab = (event: Event) => {
      if (!window.confirm("Discard unsaved changes in this tab?")) event.preventDefault()
    }
    const beforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = "" }
    window.addEventListener("rkhs:before-tab-change", beforeTab)
    window.addEventListener("beforeunload", beforeUnload)
    return () => {
      window.removeEventListener("rkhs:before-tab-change", beforeTab)
      window.removeEventListener("beforeunload", beforeUnload)
    }
  }, [dirty])
}

export function canChangeTab() {
  return window.dispatchEvent(new Event("rkhs:before-tab-change", { cancelable: true }))
}
