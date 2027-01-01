"use client"

import { useMemo, useState } from "react"
import { Check, Copy, FileCode2 } from "lucide-react"
import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"
import { chatTextDirection } from "@/lib/chat-text-direction"
import hljs from "highlight.js/lib/core"
import python from "highlight.js/lib/languages/python"
import javascript from "highlight.js/lib/languages/javascript"
import typescript from "highlight.js/lib/languages/typescript"
import bash from "highlight.js/lib/languages/bash"
import json from "highlight.js/lib/languages/json"
import xml from "highlight.js/lib/languages/xml"
import css from "highlight.js/lib/languages/css"
import sql from "highlight.js/lib/languages/sql"
import rust from "highlight.js/lib/languages/rust"
import java from "highlight.js/lib/languages/java"
import cpp from "highlight.js/lib/languages/cpp"
import yaml from "highlight.js/lib/languages/yaml"
import markdown from "highlight.js/lib/languages/markdown"

const languages = { python, javascript, typescript, bash, json, xml, css, sql, rust, java, cpp, yaml, markdown }
for (const [name, definition] of Object.entries(languages)) hljs.registerLanguage(name, definition)
const aliases: Record<string, string> = { py: "python", js: "javascript", jsx: "javascript", ts: "typescript", tsx: "typescript", sh: "bash", shell: "bash", html: "xml", yml: "yaml", md: "markdown", "c++": "cpp", c: "cpp" }

function CodeSnippet({ code, language }: { code: string; language?: string }) {
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const requested = (language || "").toLowerCase()
  const lang = aliases[requested] || requested
  // Only highlight registered languages. highlight.js escapes source before returning markup.
  const result = useMemo(() => code.length > 50000 ? null : lang && hljs.getLanguage(lang)
    ? hljs.highlight(code, { language: lang, ignoreIllegals: true })
    : !lang && code.length <= 8000 ? hljs.highlightAuto(code, Object.keys(languages)) : null, [code, lang])
  async function copy() {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(true); setCopyError(false)
      window.setTimeout(() => setCopied(false), 2000)
    } catch { setCopyError(true) }
  }
  return <div dir="ltr" className="chat-code my-2 overflow-hidden rounded-xl border">
    <div className="flex items-center justify-between gap-4 border-b px-3 py-2 text-xs">
      <span className="flex items-center gap-2 font-medium"><FileCode2 className="size-3.5" />{requested || (result?.relevance ? result.language : "Code")}</span>
      <button type="button" className="flex items-center gap-1.5 rounded px-2 py-1 hover:bg-foreground/10" onClick={() => void copy()}>
        {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}{copied ? "Copied" : copyError ? "Copy unavailable" : "Copy"}
      </button>
    </div>
    <pre className="max-h-96 overflow-auto p-3 text-[13px] leading-relaxed"><code>
      {result ? <span dangerouslySetInnerHTML={{ __html: result.value }} /> : code}
    </code></pre>
  </div>
}

export default function ChatMarkdown({ text }: { text: string }) {
  const direction = chatTextDirection(text)
  return <div dir={direction} lang={direction === "rtl" ? "fa" : undefined} className="chat-markdown min-w-0 break-words text-sm text-start">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={{
      pre({ node, children }) {
        const child = node?.children[0]
        if (child?.type !== "element" || child.tagName !== "code") return <pre>{children}</pre>
        const classes = child.properties.className
        const language = (Array.isArray(classes) ? classes.join(" ") : String(classes || "")).match(/language-([^\s]+)/)?.[1]
        const code = child.children.map((part) => part.type === "text" ? part.value : "").join("").replace(/\n$/, "")
        return <CodeSnippet code={code} language={language} />
      },
      a({ children, href }) { return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> },
      // Avoid fetching remote images automatically when reading a message.
      img({ alt, src }) { return <a href={typeof src === "string" ? src : undefined} target="_blank" rel="noopener noreferrer">{alt || "Image link"}</a> },
    }}>{text}</ReactMarkdown>
  </div>
}
