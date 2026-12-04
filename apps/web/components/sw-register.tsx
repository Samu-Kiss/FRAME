"use client"

import { useEffect } from "react"

// Registers the service worker so FRAME is installable and has an offline
// shell (v2.0 PWA). Production only: the SW caches /_next/static cache-first,
// which is safe for hashed production chunks but serves stale code under
// `next dev` (unhashed chunk names). In dev we also unregister any leftover SW.
export function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return

    if (process.env.NODE_ENV !== "production") {
      void navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const reg of regs) void reg.unregister()
      })
      return
    }

    const onLoad = () => {
      navigator.serviceWorker.register("/sw.js").catch((err) => {
        console.warn("[pwa] service worker registration failed:", err)
      })
    }
    if (document.readyState === "complete") onLoad()
    else window.addEventListener("load", onLoad, { once: true })
    return () => window.removeEventListener("load", onLoad)
  }, [])
  return null
}
