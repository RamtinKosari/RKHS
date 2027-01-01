"use client"

import { useState } from "react"
import dynamic from "next/dynamic"
import { HardDrive, Music, LayoutDashboard, Film, BookOpen, Wrench, MessageCircle, CalendarDays, Wallet, Palette, Workflow, Newspaper } from "lucide-react"

import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { ErrorBoundary } from "@/components/ErrorBoundary"
import { canChangeTab } from "@/lib/unsaved-work"

import FileManagerContent from "./FileManagerContent"
import MusicPlayerContent from "./MusicPlayerContent"
import CinemaContent from "./CinemaContent"
import UtilitiesContent from "./UtilitiesContent"
import ChatContent from "./ChatContent"
import PlannerContent from "./PlannerContent"
import FinanceContent from "./FinanceContent"
import CreativeContent from "./CreativeContent"
import AutomationContent from "./AutomationContent"
import NotificationCenter from "./NotificationCenter"
import { automationInboxEvent } from "@/lib/automation"
import NewsContent from "./NewsContent"

const BookshelfContent = dynamic(() => import("./BookshelfContent"), {
  ssr: false,
  loading: () => <p className="text-sm text-muted-foreground">Loading Bookshelf…</p>,
})

type AppTab = "storage" | "music" | "cinema" | "bookshelf" | "utilities" | "chat" | "planner" | "finance" | "creative" | "automation" | "news" | "dashboard"

export default function AppShell() {
  const [activeTab, setActiveTab] = useState<AppTab>("storage")
  const [linkedBook, setLinkedBook] = useState<string | null>(null)
  function changeTab(tab: AppTab) {
    if (tab !== activeTab && !canChangeTab()) return
    setLinkedBook(null)
    setActiveTab(tab)
  }
  function openNotificationTarget(target: "planner" | "automation") {
    if (target === "automation") {
      try { window.sessionStorage.setItem(automationInboxEvent, "1") } catch { /* Storage may be disabled. */ }
      window.dispatchEvent(new Event(automationInboxEvent))
    }
    changeTab(target)
  }
  function openBook(id: string) {
    setLinkedBook(id)
    setActiveTab("bookshelf")
  }

  return (
    <div className={`${activeTab === "chat" ? "flex h-dvh flex-col overflow-hidden" : "min-h-screen"} bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50`}>
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-50 shrink-0 border-b border-zinc-200 dark:border-zinc-800 bg-white/80 dark:bg-zinc-950/80 backdrop-blur-md">
        <div className="mx-auto flex h-12 items-center justify-between gap-2 px-3 sm:px-5">
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-zinc-900 to-zinc-700 dark:from-zinc-100 dark:to-zinc-400 flex items-center justify-center shadow-sm">
              <span className="text-xs font-bold text-white dark:text-zinc-900">RK</span>
            </div>
            <div className="hidden md:block">
              <h1 className="text-sm font-semibold tracking-tight">RKHS Home Server</h1>

            </div>
          </div>

          <Tabs value={activeTab} onValueChange={(v) => changeTab(v as AppTab)} className="nav-tabs w-fit min-w-0 overflow-x-auto overflow-y-hidden">
            <TabsList variant="line" className="h-8 w-max bg-transparent">
              <TabsTrigger value="storage" className="gap-2 px-3 text-xs">
                <HardDrive className="w-4 h-4" />
                <span className="hidden sm:inline">Storage</span>
              </TabsTrigger>
              <TabsTrigger value="music" className="gap-2 px-3 text-xs">
                <Music className="w-4 h-4" />
                <span className="hidden sm:inline">Music</span>
              </TabsTrigger>
              <TabsTrigger value="cinema" className="gap-2 px-3 text-xs">
                <Film className="w-4 h-4" />
                <span className="hidden sm:inline">Cinema</span>
              </TabsTrigger>
              <TabsTrigger value="bookshelf" className="gap-2 px-3 text-xs">
                <BookOpen className="w-4 h-4" />
                <span className="hidden sm:inline">Bookshelf</span>
              </TabsTrigger>
              <TabsTrigger value="utilities" className="gap-2 px-3 text-xs" aria-label="Utilities">
                <Wrench className="w-4 h-4" />
                <span className="hidden sm:inline">Utilities</span>
              </TabsTrigger>
              <TabsTrigger value="chat" className="gap-2 px-3 text-xs" aria-label="Chat">
                <MessageCircle className="w-4 h-4" />
                <span className="hidden sm:inline">Chat</span>
              </TabsTrigger>
              <TabsTrigger value="planner" className="gap-2 px-3 text-xs" aria-label="Planner">
                <CalendarDays className="w-4 h-4" />
                <span className="hidden sm:inline">Planner</span>
              </TabsTrigger>
              <TabsTrigger value="finance" className="gap-2 px-3 text-xs" aria-label="Personal Finance">
                <Wallet className="w-4 h-4" /><span className="hidden sm:inline">Finance</span>
              </TabsTrigger>
              <TabsTrigger value="creative" className="gap-2 px-3 text-xs" aria-label="Creative Studio">
                <Palette className="w-4 h-4" /><span className="hidden sm:inline">Creative</span>
              </TabsTrigger>
              <TabsTrigger value="automation" className="gap-2 px-3 text-xs" aria-label="Automation Studio">
                <Workflow className="w-4 h-4" /><span className="hidden sm:inline">Automation</span>
              </TabsTrigger>
              <TabsTrigger value="news" className="gap-2 px-3 text-xs" aria-label="News">
                <Newspaper className="w-4 h-4" /><span className="hidden sm:inline">News</span>
              </TabsTrigger>
              <TabsTrigger value="dashboard" className="gap-2 px-3 text-xs" aria-label="Dashboard, coming soon" disabled>
                <LayoutDashboard className="w-4 h-4" />
                <span className="hidden sm:inline">Dashboard</span>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="storage" className="mt-0 hidden" />
            <TabsContent value="music" className="mt-0 hidden" />
            <TabsContent value="cinema" className="mt-0 hidden" />
            <TabsContent value="bookshelf" className="mt-0 hidden" />
            <TabsContent value="utilities" className="mt-0 hidden" />
            <TabsContent value="chat" className="mt-0 hidden" />
            <TabsContent value="planner" className="mt-0 hidden" />
            <TabsContent value="finance" className="mt-0 hidden" />
            <TabsContent value="creative" className="mt-0 hidden" />
            <TabsContent value="automation" className="mt-0 hidden" />
            <TabsContent value="news" className="mt-0 hidden" />
            <TabsContent value="dashboard" className="mt-0 hidden" />
          </Tabs>
          <NotificationCenter onOpenTarget={openNotificationTarget} />
        </div>
      </header>

      {/* Main Content Area */}
      <main className={activeTab === "chat" ? "min-h-0 flex-1 overflow-hidden" : "p-6 md:p-10"}>
        {activeTab === "storage" && (
          <ErrorBoundary
            fallback={
              <div className="max-w-7xl mx-auto flex flex-col items-center justify-center h-[60vh] text-zinc-500 text-sm gap-2">
                <div>The Storage tab failed to load.</div>
                <div className="text-xs text-zinc-400">Try reloading, or open this page in a modern browser.</div>
              </div>
            }
          >
            <FileManagerContent />
          </ErrorBoundary>
        )}
        {activeTab === "music" && (
          <ErrorBoundary
            fallback={
              <div className="max-w-7xl mx-auto flex flex-col items-center justify-center h-[60vh] text-zinc-500 text-sm gap-2">
                <div>The Music tab failed to load.</div>
                <div className="text-xs text-zinc-400">Try reloading, or open this page in a modern browser.</div>
              </div>
            }
          >
            <MusicPlayerContent />
          </ErrorBoundary>
        )}
        {activeTab === "cinema" && (
          <ErrorBoundary
            fallback={
              <div className="max-w-7xl mx-auto flex flex-col items-center justify-center h-[60vh] text-zinc-500 text-sm gap-2">
                <div>The Cinema tab failed to load.</div>
                <div className="text-xs text-zinc-400">Try reloading, or open this page in a modern browser.</div>
              </div>
            }
          >
            <CinemaContent />
          </ErrorBoundary>
        )}
        {activeTab === "bookshelf" && (
          <ErrorBoundary
            fallback={
              <div className="max-w-7xl mx-auto flex flex-col items-center justify-center h-[60vh] text-zinc-500 text-sm gap-2">
                <div>The Bookshelf tab failed to load.</div>
                <div className="text-xs text-zinc-400">Try reloading, or open this page in a modern browser.</div>
              </div>
            }
          >
            <BookshelfContent initialOpenBook={linkedBook} />
          </ErrorBoundary>
        )}
        {activeTab === "utilities" && (
          <ErrorBoundary fallback={<p className="text-sm text-zinc-500">Utilities could not load. Please reload the page.</p>}>
            <UtilitiesContent />
          </ErrorBoundary>
        )}
        {activeTab === "chat" && (
          <ErrorBoundary fallback={<p className="text-sm text-zinc-500">Chat could not load. Please reload the page.</p>}>
            <ChatContent />
          </ErrorBoundary>
        )}
        {activeTab === "planner" && (
          <ErrorBoundary fallback={<p className="text-sm text-zinc-500">Planner could not load. Please reload the page.</p>}>
            <PlannerContent onOpenBook={openBook} />
          </ErrorBoundary>
        )}
        {activeTab === "finance" && <ErrorBoundary fallback={<p>Personal Finance could not load.</p>}><FinanceContent /></ErrorBoundary>}
        {activeTab === "creative" && <ErrorBoundary fallback={<p>Creative Studio could not load.</p>}><CreativeContent /></ErrorBoundary>}
        {activeTab === "automation" && <ErrorBoundary fallback={<p>Automation Studio could not load.</p>}><AutomationContent /></ErrorBoundary>}
        {activeTab === "news" && <ErrorBoundary fallback={<p>News could not load.</p>}><NewsContent /></ErrorBoundary>}
        {activeTab === "dashboard" && (
          <div className="max-w-7xl mx-auto flex items-center justify-center h-[60vh] text-zinc-500 text-sm">
            Dashboard coming soon.
          </div>
        )}
      </main>
    </div>
  )
}
