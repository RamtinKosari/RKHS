"use client"

import Image from "next/image"
import { useState } from "react"
import { cn } from "@/lib/utils"
import type { Article } from "@/lib/news"

export default function NewsImage({ article, className }: { article: Article; className?: string }) {
  const [failed, setFailed] = useState(false)
  if (article.manual || (!article.image_url && article.category !== "technology") || failed) return null
  return <div className={cn("relative shrink-0 overflow-hidden rounded-lg bg-muted", className)}>
    <Image unoptimized src={"/api/news/articles/" + article.id + "/image"} alt="" fill sizes="(max-width: 640px) 100vw, 240px"
      className="object-cover" onError={() => setFailed(true)} />
  </div>
}
