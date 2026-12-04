"use client"

import { useEffect, useState } from "react"
import { WifiOff } from "lucide-react"
import { useI18n } from "@/lib/i18n"

/** In-app banner shown while the browser reports no network connection. */
export function OfflineBanner() {
  const { t } = useI18n()
  const [offline, setOffline] = useState(false)

  useEffect(() => {
    const update = () => setOffline(!navigator.onLine)
    update()
    window.addEventListener("online", update)
    window.addEventListener("offline", update)
    return () => {
      window.removeEventListener("online", update)
      window.removeEventListener("offline", update)
    }
  }, [])

  if (!offline) return null
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 border-b border-smpte-yellow/40 bg-smpte-yellow/10 px-4 py-2 text-center text-xs text-smpte-yellow"
    >
      <WifiOff size={13} aria-hidden="true" />
      {t("offline.banner")}
    </div>
  )
}
