export const notificationSounds = ["chime", "bell", "pulse", "digital", "silent"] as const
export type NotificationSound = typeof notificationSounds[number]
export const soundLabels: Record<NotificationSound, string> = {
  chime: "Soft chime", bell: "Bell", pulse: "Pulse", digital: "Digital", silent: "Silent",
}

const tones: Record<Exclude<NotificationSound, "silent">, [number, number, number][]> = {
  chime: [[660, 0, 0.16], [880, 0.12, 0.23]],
  bell: [[1046, 0, 0.36], [1568, 0.015, 0.22]],
  pulse: [[440, 0, 0.12], [440, 0.19, 0.12]],
  digital: [[740, 0, 0.08], [988, 0.10, 0.10], [1175, 0.22, 0.12]],
}
let context: AudioContext | null = null
const preference = "rkhs-notification-sound"
export const soundPreferenceEvent = "rkhs-notification-sound-change"

export function notificationSoundEnabled() {
  try { return window.localStorage.getItem(preference) !== "muted" } catch { return true }
}

export function primeNotificationAudio() {
  try {
    if (!context || context.state === "closed") context = new AudioContext()
    if (context.state === "suspended") void context.resume().catch(() => {})
    return context
  } catch { return null }
}

export function setNotificationSoundEnabled(enabled: boolean) {
  try { window.localStorage.setItem(preference, enabled ? "enabled" : "muted") } catch { /* Storage may be disabled. */ }
  if (enabled) primeNotificationAudio()
  window.dispatchEvent(new Event(soundPreferenceEvent))
}

export function playNotificationSound(sound: NotificationSound = "chime", delay = 0, preview = false) {
  if (sound === "silent" || (!preview && !notificationSoundEnabled())) return
  const audio = primeNotificationAudio()
  if (!audio || !tones[sound] || (!preview && audio.state !== "running")) return
  const start = audio.currentTime + 0.025 + delay
  for (const [frequency, offset, duration] of tones[sound]) {
    const oscillator = audio.createOscillator()
    const gain = audio.createGain()
    const at = start + offset
    oscillator.type = "sine"
    oscillator.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, at)
    gain.gain.exponentialRampToValueAtTime(0.075, at + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration)
    oscillator.connect(gain); gain.connect(audio.destination)
    oscillator.start(at); oscillator.stop(at + duration + 0.01)
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect() }
  }
}
