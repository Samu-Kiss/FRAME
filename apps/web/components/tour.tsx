"use client"

import { useEffect, useId, useState } from "react"
import { X, ArrowRight } from "lucide-react"
import { IconButton, SmpteBar, useDialog } from "@/components/ui"
import { useI18n } from "@/lib/i18n"
import { SMPTE } from "@/lib/theme"

// Lightweight guided tour (v2.0 §1.10). Highlights nav modules with
// coach-marks; "seen" state persists in localStorage so it shows once,
// with a manual relaunch entry point. Copy lives in lib/dict.ts (tour.*).

const STEPS: { selector: string; key: string }[] = [
  { selector: "nav-dashboard", key: "dashboard" },
  { selector: "nav-script", key: "script" },
  { selector: "nav-shotlist", key: "shotlist" },
  { selector: "nav-people", key: "people" },
  { selector: "nav-budget", key: "budget" },
  { selector: "nav-schedule", key: "schedule" },
  { selector: "nav-exports", key: "exports" },
]

const STORAGE_KEY = "frame-tour-seen"

export function useTour() {
  const [active, setActive] = useState(false)
  const start = () => setActive(true)
  const stop = () => {
    setActive(false)
    try { window.localStorage.setItem(STORAGE_KEY, "1") } catch {}
  }
  return { active, start, stop }
}

export function hasSeenTour(): boolean {
  try { return window.localStorage.getItem(STORAGE_KEY) === "1" } catch { return true }
}

export function Tour({ active, onClose }: { active: boolean; onClose: () => void }) {
  const { t } = useI18n()
  const [step, setStep] = useState(0)
  const [rect, setRect] = useState<DOMRect | null>(null)
  const ref = useDialog(active, onClose)
  const titleId = useId()
  const bodyId = useId()

  useEffect(() => {
    if (!active) return
    setStep(0)
  }, [active])

  useEffect(() => {
    if (!active) return
    const current = STEPS[step]
    if (!current) return
    const el = document.querySelector(`[data-tour="${current.selector}"]`)
    if (el) {
      el.scrollIntoView({ block: "nearest" })
      const r = el.getBoundingClientRect()
      // hidden (e.g. mobile drawer closed) → centre the card instead
      setRect(r.width > 0 && r.right > 0 ? r : null)
    } else {
      setRect(null)
    }
  }, [active, step])

  if (!active) return null
  const current = STEPS[step]
  if (!current) return null
  const isLast = step === STEPS.length - 1

  // position the card next to the highlighted nav item (sidebar is on the left),
  // clamped to the viewport on small screens
  const vw = typeof window !== "undefined" ? window.innerWidth : 1024
  const vh = typeof window !== "undefined" ? window.innerHeight : 768
  const width = Math.min(300, vw - 32)
  const cardStyle: React.CSSProperties = rect
    ? { position: "fixed", top: Math.max(16, Math.min(rect.top, vh - 220)), left: Math.max(16, Math.min(rect.right + 16, vw - width - 16)), zIndex: 1000, width }
    : { position: "fixed", top: 120, left: Math.max(16, (vw - width) / 2), zIndex: 1000, width }

  return (
    <>
      {/* dim overlay with a cut-out ring around the target */}
      <div className="fixed inset-0 z-[999] bg-black/60" onClick={onClose} aria-hidden="true" />
      {rect ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-[1000] rounded-[4px]"
          style={{
            top: rect.top - 4,
            left: rect.left - 4,
            width: rect.width + 8,
            height: rect.height + 8,
            boxShadow: `0 0 0 2px ${SMPTE.cyan}, 0 0 0 9999px rgba(0,0,0,0.6)`,
          }}
        />
      ) : null}

      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        tabIndex={-1}
        style={cardStyle}
        className="overflow-hidden rounded-md border border-border bg-surface shadow-2xl outline-none"
      >
        <SmpteBar h={3} />
        <div className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-mono text-[9px] uppercase tracking-[0.16em] text-muted">
              {t("tour.step", { n: step + 1, total: STEPS.length })}
            </span>
            <IconButton label={t("tour.close")} onClick={onClose}>
              <X size={14} />
            </IconButton>
          </div>
          <h3 id={titleId} className="font-display mb-1.5 text-sm font-bold">{t(`tour.${current.key}.title`)}</h3>
          <p id={bodyId} className="mb-4 text-[11px] leading-relaxed text-muted">{t(`tour.${current.key}.body`)}</p>
          <div className="flex items-center justify-between">
            <button
              className="font-mono cursor-pointer text-[10px] uppercase tracking-wider text-muted hover:text-text"
              onClick={onClose}
            >
              {t("tour.skip")}
            </button>
            <button
              className="font-display flex cursor-pointer items-center gap-1.5 rounded-[3px] bg-text px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[0.1em] text-bg"
              onClick={() => (isLast ? onClose() : setStep((s) => s + 1))}
            >
              {isLast ? t("tour.finish") : t("tour.next")} {!isLast ? <ArrowRight size={11} aria-hidden="true" /> : null}
            </button>
          </div>
        </div>
      </div>
    </>
  )
}
