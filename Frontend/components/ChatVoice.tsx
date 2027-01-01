"use client"

import { Fragment, useEffect, useRef, useState } from "react"
import { Mic, Pause, Play, Square, X, AudioLines, Languages } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { chatTextDirection, isLatinSpeechWord } from "@/lib/chat-text-direction"
import { chatRequest } from "@/lib/chat"
import { cn } from "@/lib/utils"

export type VoiceInfo = { kind: "voice"; duration: number; waveform: number[] }
export type SpeechWord = { text: string; start: number; end: number; join?: boolean }
export type Transcript = { text: string; words: SpeechWord[] }
export const SPEECH_LANGUAGES = [{ code: "en", name: "English" }, { code: "fa", name: "Persian" }, { code: "de", name: "German" }]

function SpeechLanguageSelect({ value, onChange, disabled, label }: {
  value: string; onChange: (value: string) => void; disabled?: boolean; label: string
}) {
  return <Select value={value} onValueChange={onChange} disabled={disabled}>
    <SelectTrigger type="button" size="sm" aria-label={label} className="gap-1.5 border-border bg-muted/40 text-xs">
      <Languages className="size-3.5 text-muted-foreground" /><SelectValue />
    </SelectTrigger>
    <SelectContent position="popper" side="top" align="start">
      {SPEECH_LANGUAGES.map((language) => <SelectItem key={language.code} value={language.code}>{language.name}</SelectItem>)}
    </SelectContent>
  </Select>
}

function TranscriptWords({ words, direction, onSeek }: {
  words: SpeechWord[]; direction: "rtl" | "ltr"; onSeek: (time: number) => void
}) {
  // Keep consecutive English words together as an LTR run inside Persian text.
  const runs: { latin: boolean; words: SpeechWord[] }[] = []
  for (const word of words) {
    const latin = direction === "rtl" && isLatinSpeechWord(word.text)
    const previous = runs.at(-1)
    if (previous?.latin === latin) previous.words.push(word)
    else runs.push({ latin, words: [word] })
  }
  return <div dir={direction} className="chat-transcript text-xs leading-7">
    {runs.map((run, i) => <Fragment key={i}>
      {i > 0 && !run.words[0].join && " "}
      <span dir={run.latin ? "ltr" : undefined} className={run.latin ? "inline-block" : undefined}>
        {run.words.map((word, j) => <Fragment key={j}>
          {j > 0 && !word.join && " "}
          <button type="button" title={`Seek to ${clock(word.start)}`} onClick={() => onSeek(word.start)}
            className="rounded bg-muted px-1 hover:bg-muted/70"><bdi>{word.text}</bdi></button>
        </Fragment>)}
      </span>
    </Fragment>)}
  </div>
}

function microphone() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error("Microphone access requires HTTPS or localhost.")
  return navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } })
}
function clock(seconds: number) {
  const n = Math.max(0, Math.floor(seconds))
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`
}
function peaks(values: number[]) {
  if (!values.length) return Array(48).fill(0.15) as number[]
  const max = Math.max(0.01, ...values)
  return Array.from({ length: 48 }, (_, i) => {
    const start = Math.floor(i * values.length / 48), end = Math.max(start + 1, Math.floor((i+1) * values.length / 48))
    return Math.min(1, Math.max(.08, Math.max(...values.slice(start, end)) / max))
  })
}

export async function analyzeVoice(file: File): Promise<VoiceInfo | null> {
  if (!file.type.startsWith("audio/")) return null
  const context = new AudioContext()
  try {
    const decoded = await context.decodeAudioData(await file.arrayBuffer())
    if (decoded.duration <= 0 || decoded.duration > 120) return null
    const channel = decoded.getChannelData(0), levels: number[] = []
    const stride = Math.max(1, Math.floor(channel.length / 48))
    for (let i = 0; i < channel.length; i += stride) {
      let sum = 0
      for (let j = i; j < Math.min(i + stride, channel.length); j++) sum += channel[j] ** 2
      levels.push(Math.sqrt(sum / Math.min(stride, channel.length - i)))
    }
    return { kind: "voice", duration: decoded.duration, waveform: peaks(levels) }
  } catch { return null } finally { void context.close() }
}

export function VoicePlayer({ src, waveform, duration = 0, seekTo }: { src: string; waveform?: number[] | null; duration?: number | null; seekTo?: { time: number } | null }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [length, setLength] = useState(duration || 0)
  useEffect(() => {
    if (seekTo && audio.current) { audio.current.currentTime = seekTo.time; setTime(seekTo.time); void audio.current.play().catch(() => {}) }
  }, [seekTo])
  const bars = waveform?.length ? waveform : Array.from({ length: 48 }, (_, i) => .15 + Math.abs(Math.sin(i * 2.3)) * .7)
  const progress = length ? time / length : 0
  return <div className="flex min-w-48 items-center gap-2 rounded-xl bg-primary/10 px-2 py-2">
    <audio ref={audio} src={src} onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
      onLoadedMetadata={(e) => { if (Number.isFinite(e.currentTarget.duration)) setLength(e.currentTarget.duration) }}
      onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setTime(0) }} />
    <Button type="button" size="icon-sm" variant="ghost" aria-label={playing ? "Pause voice message" : "Play voice message"} onClick={() => {
      if (!audio.current) return
      if (playing) audio.current.pause()
      else void audio.current.play().catch(() => setPlaying(false))
    }}>{playing ? <Pause /> : <Play />}</Button>
    <div className="relative min-w-20 flex-1">
      <div className="flex h-8 items-center gap-[2px] overflow-hidden" aria-hidden>
        {bars.map((v, i) => <span key={i} className={cn("min-w-[2px] flex-1 rounded-full transition-colors", i / bars.length <= progress ? "bg-primary" : "bg-primary/35")}
          style={{ height: `${Math.max(10, Math.min(100, v * 100))}%` }} />)}
      </div>
      <input type="range" min={0} max={length || 1} step={.1} value={Math.min(time, length || 1)} aria-label="Seek voice message"
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0" onChange={(e) => {
          if (audio.current) { audio.current.currentTime = Number(e.target.value); setTime(Number(e.target.value)) }
        }} />
    </div>
    <span className="text-xs tabular-nums text-muted-foreground">{clock(playing ? time : length)}</span>
  </div>
}

export function VoiceRecorder({ onRecorded, onError, disabled }: {
  onRecorded: (file: File, info: VoiceInfo) => void; onError: (message: string) => void; disabled?: boolean
}) {
  const [recording, setRecording] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const recorder = useRef<MediaRecorder | null>(null)
  const resources = useRef<{ stream?: MediaStream; context?: AudioContext; timer?: number } | null>(null)
  const discard = useRef(false)
  function cleanup() {
    const r = resources.current
    if (r?.timer) window.clearInterval(r.timer)
    r?.stream?.getTracks().forEach((t) => t.stop())
    if (r?.context && r.context.state !== "closed") void r.context.close()
    resources.current = null
  }
  useEffect(() => () => {
    discard.current = true
    if (recorder.current?.state === "recording") recorder.current.stop()
    cleanup()
  }, [])
  async function start() {
    try {
      if (typeof MediaRecorder === "undefined") throw new Error("Voice recording is unavailable in this browser.")
      const stream = await microphone()
      resources.current = { stream }
      const context = new AudioContext(); resources.current.context = context
      const analyser = context.createAnalyser(); analyser.fftSize = 256
      context.createMediaStreamSource(stream).connect(analyser)
      const buffer = new Uint8Array(analyser.fftSize), levels: number[] = [], chunks: Blob[] = []
      const mime = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported(t))
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined)
      recorder.current = rec; discard.current = false
      const started = Date.now()
      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
      rec.onerror = () => { discard.current = true; onError("Voice recording failed."); cleanup(); setRecording(false) }
      rec.onstop = () => {
        const duration = Math.min(120, (Date.now() - started) / 1000)
        if (!discard.current && chunks.length && duration > .1) {
          const type = rec.mimeType.split(";")[0] || "audio/webm"
          const ext = type.includes("ogg") ? "ogg" : type.includes("mp4") ? "m4a" : "webm"
          onRecorded(new File(chunks, `voice-message.${ext}`, { type }), { kind: "voice", duration, waveform: peaks(levels) })
        }
        cleanup(); recorder.current = null; setRecording(false); setElapsed(0)
      }
      rec.start(250); setRecording(true)
      resources.current.timer = window.setInterval(() => {
        analyser.getByteTimeDomainData(buffer)
        let sum = 0
        for (const v of buffer) sum += ((v - 128) / 128) ** 2
        levels.push(Math.sqrt(sum / buffer.length))
        const seconds = (Date.now() - started) / 1000; setElapsed(seconds)
        if (seconds >= 120 && rec.state === "recording") rec.stop()
      }, 100)
    } catch (e) { cleanup(); onError(e instanceof Error ? e.message : "Could not access the microphone.") }
  }
  return <div className="flex items-center gap-2">
    {recording ? <>
      <Button type="button" size="sm" variant="destructive" onClick={() => { discard.current = true; recorder.current?.stop() }}><X /> Cancel</Button>
      <Button type="button" size="sm" onClick={() => recorder.current?.stop()}><Square /> Finish {clock(elapsed)}</Button>
      <AudioLines className="size-4 animate-pulse text-primary" />
    </> : <Button type="button" size="icon-sm" variant="ghost" title="Record voice message" aria-label="Record voice message" disabled={disabled} onClick={() => void start()}><Mic /></Button>}
  </div>
}

type SpeechEvent = { type: string; open?: SpeechWord[]; words?: SpeechWord[]; tail?: SpeechWord[]; p?: number }
type StreamState = {
  identity: string; sid: string; stream: MediaStream; context: AudioContext; node: AudioWorkletNode
  queue: Promise<void>; flush?: () => void; failed: boolean; stopping: boolean; timer?: number
}

export function LiveDictation({ ensureIdentity, onText, onError, onPreview }: {
  ensureIdentity: () => Promise<string>; onText: (text: string) => void; onError: (message: string) => void
  onPreview: (text: string | null) => void
}) {
  const [language, setLanguage] = useState("en")
  const [running, setRunning] = useState(false)
  const [starting, setStarting] = useState(false)
  const state = useRef<StreamState | null>(null)
  const callbacks = useRef({ onText, onError, onPreview })
  const stopRef = useRef<() => Promise<void>>(async () => {})
  useEffect(() => { callbacks.current = { onText, onError, onPreview } }, [onText, onError, onPreview])
  function release(s: StreamState) {
    if (s.timer) window.clearInterval(s.timer)
    s.node.disconnect(); s.stream.getTracks().forEach((t) => t.stop())
    if (s.context.state !== "closed") void s.context.close()
  }
  useEffect(() => () => {
    const s = state.current
    if (s && !s.stopping) {
      s.failed = true; release(s)
      void s.queue.catch(() => {}).then(() => chatRequest(`/speech/streams/${s.sid}/close`, { method: "POST", identity: s.identity, json: {} })).catch(() => {})
      state.current = null
    }
  }, [])
  async function start() {
    if (state.current || starting) return
    setStarting(true)
    let stream: MediaStream | undefined, context: AudioContext | undefined, sid = "", identity = ""
    try {
      stream = await microphone(); context = new AudioContext()
      await context.audioWorklet.addModule("/chat-pcm-worklet.js")
      identity = await ensureIdentity()
      sid = (await chatRequest<{ stream: string }>("/speech/streams", { method: "POST", identity, json: { language } })).stream
      const node = new AudioWorkletNode(context, "chat-pcm")
      const s: StreamState = { identity, sid, stream, context, node, queue: Promise.resolve(), failed: false, stopping: false }
      state.current = s
      let committed: SpeechWord[] = [], draft: SpeechWord[] = [], nativeCommit = false
      const display = () => [...committed, ...draft].reduce((text, word) =>
        text + (text && !(word as SpeechWord & { join?: boolean }).join ? " " : "") + word.text, "")
      node.port.onmessage = ({ data }: MessageEvent<{ samples?: number[]; flushed?: boolean }>) => {
        if (data.flushed) { s.flush?.(); return }
        if (!data.samples?.length || s.failed) return
        const samples = data.samples
        s.queue = s.queue.then(async () => {
          if (s.failed) return
          const response = await chatRequest<{ events: SpeechEvent[] }>(
            `/speech/streams/${s.sid}/push`, { method: "POST", identity: s.identity, json: { samples } })
          let ended = false
          for (const event of response.events) {
            if (event.type === "commit") { committed.push(...(event.words || [])); draft = []; nativeCommit = true }
            if (event.type === "replace") { committed = event.words || []; draft = [] }
            if (event.type === "partial") {
              draft = [...(event.open || []), ...(event.tail || [])]
              if (draft.length) nativeCommit = false
            }
            if (event.type === "eou" && (event.p || 0) > .5) ended = true
          }
          callbacks.current.onPreview(display())
          // The SDK's Silero VAD and end-of-turn head determine when a turn ends.
          if (ended && display().trim() && !s.stopping) void stopRef.current()
        }).catch((e) => {
          s.failed = true
          callbacks.current.onError(e instanceof Error ? e.message : "Dictation failed.")
          if (!s.stopping) void stopRef.current()
        })
      }
      const source = context.createMediaStreamSource(stream)
      source.connect(node)
      const gain = context.createGain(); gain.gain.value = 0; node.connect(gain); gain.connect(context.destination)
      // Fall back to an idle timeout if a model has no end-of-turn head.
      const analyser = context.createAnalyser(); analyser.fftSize = 1024; source.connect(analyser)
      const buffer = new Float32Array(analyser.fftSize)
      const began = Date.now()
      let lastSound = began, heard = false
      s.timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(buffer)
        let energy = 0
        for (const value of buffer) energy += value * value
        const now = Date.now()
        if (Math.sqrt(energy / buffer.length) > .015) { heard = true; lastSound = now }
        // Some bundled models do not emit EOU events. A native VAD-driven
        // commit plus a quiet microphone provides a quicker endpoint then.
        if ((nativeCommit && heard && now - lastSound > 1000) || (heard && now - lastSound > 3000) || (!heard && now - began > 10000) || now - began > 110000) {
          if (!s.stopping) void stopRef.current()
        }
      }, 200)
      callbacks.current.onPreview(""); setRunning(true)
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop()); if (context && context.state !== "closed") void context.close()
      if (sid) void chatRequest(`/speech/streams/${sid}/close`, { method: "POST", identity, json: {} }).catch(() => {})
      callbacks.current.onError(e instanceof Error ? e.message : "Could not start dictation.")
    } finally { setStarting(false) }
  }
  async function stop() {
    const s = state.current
    if (!s || s.stopping) return
    s.stopping = true
    try {
      await new Promise<void>((resolve) => {
        s.flush = resolve; s.node.port.postMessage("flush"); window.setTimeout(resolve, 1000)
      })
      release(s); await s.queue
      if (s.failed) {
        await chatRequest(`/speech/streams/${s.sid}/close`, { method: "POST", identity: s.identity, json: {} }); return
      }
      const result = await chatRequest<Transcript>(`/speech/streams/${s.sid}/finish`, { method: "POST", identity: s.identity, json: {} })
      if (result.text) callbacks.current.onText(result.text)
    } catch (e) { callbacks.current.onError(e instanceof Error ? e.message : "Could not finish dictation.") }
    finally { state.current = null; setRunning(false); callbacks.current.onPreview(null) }
  }
  useEffect(() => { stopRef.current = stop })
  return <div className="flex items-center gap-1">
    <SpeechLanguageSelect label="Speech language" value={language} onChange={setLanguage} disabled={running || starting} />
    <Button type="button" size="sm" variant={running ? "destructive" : "ghost"} disabled={starting}
      title={running ? "Stop dictation" : "Start live dictation"} aria-label={running ? "Stop dictation" : "Start live dictation"}
      onClick={() => void (running ? stop() : start())}>
      {running ? <Square /> : <AudioLines />} {running ? "Stop" : "Dictate"}
    </Button>
  </div>
}

export function PendingVoice({ file, info }: { file: File; info: VoiceInfo }) {
  const [url, setUrl] = useState("")
  useEffect(() => {
    const next = URL.createObjectURL(file)
    let active = true
    void Promise.resolve().then(() => { if (active) setUrl(next) })
    return () => { active = false; URL.revokeObjectURL(next) }
  }, [file])
  return url ? <VoicePlayer src={url} waveform={info.waveform} duration={info.duration} /> : null
}

export function SpeechTranscript({ load, ensureIdentity, onSeek }: {
  load: () => Promise<Blob>; ensureIdentity: () => Promise<string>; onSeek: (time: number) => void
}) {
  const [language, setLanguage] = useState("en")
  const [result, setResult] = useState<Transcript | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function transcribe() {
    setBusy(true); setError("")
    try {
      const identity = await ensureIdentity(), blob = await load(), form = new FormData()
      form.set("file", blob, "recording"); form.set("language", language)
      setResult(await chatRequest<Transcript>("/speech/transcribe", { method: "POST", identity, form, direct: true }))
    } catch (e) { setError(e instanceof Error ? e.message : "Transcription failed.") } finally { setBusy(false) }
  }
  return <div className="space-y-2">
    <div className="flex flex-wrap items-center gap-2">
      <SpeechLanguageSelect label="Transcription language" value={language} onChange={setLanguage} disabled={busy} />
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void transcribe()}>{busy ? "Transcribing…" : "Transcribe locally"}</Button>
    </div>
    {result && <div className="space-y-2 rounded-lg border p-2 text-sm">
      <p dir={chatTextDirection(result.text, language)} lang={language} className="chat-transcript whitespace-pre-wrap text-start">{result.text || "No speech detected."}</p>
      <TranscriptWords words={result.words} direction={chatTextDirection(result.text, language)} onSeek={onSeek} />
    </div>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </div>
}
