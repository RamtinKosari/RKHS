"use client"

import { useEffect, useState } from "react"
import { Volume2, VolumeX } from "lucide-react"
import { Button } from "@/components/ui/button"
import { notificationSoundEnabled, playNotificationSound, setNotificationSoundEnabled, soundPreferenceEvent } from "@/lib/notification-sound"

export default function NotificationSoundControl() {
  const [enabled, setEnabled] = useState(true)
  useEffect(() => {
    const update = () => setEnabled(notificationSoundEnabled())
    update()
    window.addEventListener(soundPreferenceEvent, update)
    window.addEventListener("storage", update)
    return () => { window.removeEventListener(soundPreferenceEvent, update); window.removeEventListener("storage", update) }
  }, [])
  return <div className="flex flex-wrap gap-2">
    <Button variant="outline" size="sm" onClick={() => setNotificationSoundEnabled(!enabled)}>
      {enabled ? <Volume2 /> : <VolumeX />}{enabled ? "Mute sounds" : "Enable sounds"}
    </Button>
    <Button variant="ghost" size="sm" onClick={() => playNotificationSound("chime", 0, true)}>Test sound</Button>
  </div>
}
