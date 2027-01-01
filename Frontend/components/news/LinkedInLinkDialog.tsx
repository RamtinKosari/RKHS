"use client"

import { useState } from "react"
import { Link2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { studioApi } from "@/lib/studio-api"
import type { Article, NewsCategory } from "@/lib/news"

export default function LinkedInLinkDialog({ onAdded }: { onAdded: (article: Article) => void }) {
  const [open, setOpen] = useState(false)
  const [url, setUrl] = useState("")
  const [title, setTitle] = useState("")
  const [author, setAuthor] = useState("")
  const [summary, setSummary] = useState("")
  const [category, setCategory] = useState<NewsCategory>("technology")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError("")
    try {
      const result = await studioApi<{ article: Article }>("news/links", "POST", { url, title, author, summary, category })
      setOpen(false); setUrl(""); setTitle(""); setAuthor(""); setSummary(""); setCategory("technology")
      onAdded(result.article)
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save link") }
    finally { setBusy(false) }
  }
  return <Dialog open={open} onOpenChange={v => { if (!busy) { setOpen(v); setError("") } }}>
    <DialogTrigger asChild><Button variant="outline"><Link2 className="size-4" /> Add LinkedIn post</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>Add LinkedIn post</DialogTitle>
        <DialogDescription>Paste the post link and any excerpt you want to keep. RKHS does not sign in to LinkedIn or fetch the post.</DialogDescription></DialogHeader>
      <form className="grid gap-3" onSubmit={e => void save(e)}>
        <label className="grid gap-1 text-sm">Post URL<Input type="url" required maxLength={2048} placeholder="https://www.linkedin.com/posts/…" value={url} onChange={e => setUrl(e.target.value)} /></label>
        <label className="grid gap-1 text-sm">Title<Input required maxLength={500} placeholder="Name this discovery" value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label className="grid gap-1 text-sm">Author (optional)<Input maxLength={200} value={author} onChange={e => setAuthor(e.target.value)} /></label>
        <label className="grid gap-1 text-sm">Save in<Select value={category} onValueChange={v => setCategory(v as NewsCategory)}>
          <SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="technology">Technology</SelectItem><SelectItem value="paper">Papers</SelectItem></SelectContent></Select></label>
        <label className="grid gap-1 text-sm">Excerpt (optional)<textarea dir="auto" maxLength={30000} className="min-h-24 rounded-lg border bg-background p-2" value={summary} onChange={e => setSummary(e.target.value)} /></label>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Save to News"}</Button>
      </form>
    </DialogContent>
  </Dialog>
}
