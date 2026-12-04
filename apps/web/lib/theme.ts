// SMPTE semantic color system (§1.7) — colors are information, not decoration.

import { lookup } from "./i18n-core"

export const SMPTE = {
  white: "#F0F0F0",
  yellow: "#EFC000",
  cyan: "#00D4DE",
  green: "#00C853",
  magenta: "#CC00AA",
  red: "#FF3530",
  blue: "#2860FF",
} as const

export const SMPTE_LIST = [
  SMPTE.white, SMPTE.yellow, SMPTE.cyan, SMPTE.green, SMPTE.magenta, SMPTE.red, SMPTE.blue,
]

/** Neutral grey for text-bearing "inactive" states — passes WCAG AA (≥4.5:1) on bg and surface. */
export const GREY = "#8A8A8A"

export interface StatusStyle {
  /** Translated on every read, in the current UI language. */
  readonly label: string
  color: string
}

// Labels are getters so each read follows the current language (lib/dict.ts
// `<ns>.<KEY>`), including in components that don't subscribe to i18n.
function statusMap(ns: string, entries: Record<string, [en: string, color: string]>): Record<string, StatusStyle> {
  const out: Record<string, StatusStyle> = {}
  for (const [key, [en, color]] of Object.entries(entries)) {
    out[key] = {
      color,
      get label() {
        return lookup(`${ns}.${key}`) ?? en
      },
    }
  }
  return out
}

export const SHOT_STATUS = statusMap("shotStatus", {
  NOT_FILMED: ["Not filmed", SMPTE.blue],
  IN_PROGRESS: ["In progress", SMPTE.yellow],
  FILMED: ["Filmed", SMPTE.green],
  APPROVED: ["Approved", SMPTE.white],
  DISCARDED: ["Discarded", SMPTE.magenta],
})

export const TASK_STATUS = statusMap("taskStatus", {
  PENDING: ["Pending", SMPTE.blue],
  IN_PROGRESS: ["In progress", SMPTE.yellow],
  DONE: ["Done", SMPTE.green],
  BLOCKED: ["Blocked", SMPTE.red],
  CANCELLED: ["Cancelled", GREY],
})

export const TASK_PRIORITY = statusMap("priority", {
  LOW: ["Low", GREY],
  MEDIUM: ["Medium", SMPTE.cyan],
  HIGH: ["High", SMPTE.yellow],
  URGENT: ["Urgent", SMPTE.red],
})

export const PROP_STATUS = statusMap("propStatus", {
  SEARCHING: ["Searching", SMPTE.yellow],
  IN_FABRICATION: ["In fabrication", SMPTE.cyan],
  CONFIRMED: ["Confirmed", SMPTE.white],
  IN_STORAGE: ["In storage", SMPTE.blue],
  ON_SET: ["On set", SMPTE.green],
  RETURNED: ["Returned", GREY],
})

export const PERMIT_STATUS = statusMap("permit", {
  NOT_REQUIRED: ["No permit needed", GREY],
  PENDING: ["Permit pending", SMPTE.red],
  IN_PROCESS: ["Permit in process", SMPTE.yellow],
  OBTAINED: ["Permit obtained", SMPTE.green],
})

export const DAY_STATUS = statusMap("dayStatus", {
  PLANNED: ["Planned", SMPTE.blue],
  IN_PROGRESS: ["In progress", SMPTE.yellow],
  COMPLETED: ["Completed", SMPTE.green],
  POSTPONED: ["Postponed", SMPTE.red],
})

export const PROJECT_STATUS = statusMap("projectStatus", {
  DEVELOPMENT: ["Development", SMPTE.cyan],
  PRE_PRODUCTION: ["Pre-production", SMPTE.yellow],
  PRODUCTION: ["Production", SMPTE.red],
  POST_PRODUCTION: ["Post-production", SMPTE.green],
  DELIVERED: ["Delivered", SMPTE.white],
  ARCHIVED: ["Archived", GREY],
})

// Department → SMPTE accent (§1.7: cyan photo, green post, magenta art/wardrobe, blue production)
export const DEPARTMENT_COLOR: Record<string, string> = {
  DIRECTION: SMPTE.white,
  PRODUCTION: SMPTE.blue,
  PHOTOGRAPHY: SMPTE.cyan,
  ART: SMPTE.magenta,
  MAKEUP_HAIR: SMPTE.magenta,
  WARDROBE: SMPTE.magenta,
  SOUND: SMPTE.green,
  POST: SMPTE.green,
  TALENT: SMPTE.yellow,
  CLIENT: GREY,
  OTHER: GREY,
}

export const BLOCK_STYLE: Record<string, { border: string; text: string; bg: string }> = {
  SETUP: { bg: "#1A1A1A", border: "#2E2E2E", text: "#8A8A8A" },
  SHOOTING: { bg: "#08111F", border: SMPTE.blue + "55", text: SMPTE.blue },
  CATERING: { bg: "#141007", border: SMPTE.yellow + "44", text: SMPTE.yellow },
  BREAK: { bg: "#111111", border: "#222222", text: GREY },
  WARDROBE_CHANGE: { bg: "#160B14", border: SMPTE.magenta + "44", text: SMPTE.magenta },
  TRAVEL: { bg: "#061313", border: SMPTE.cyan + "44", text: SMPTE.cyan },
  PICKUP: { bg: "#061313", border: SMPTE.cyan + "44", text: SMPTE.cyan },
  WRAP: { bg: "#101010", border: "#222222", text: GREY },
  OTHER: { bg: "#1A1A1A", border: "#2E2E2E", text: "#8A8A8A" },
}

/** Human label for an enum value; translated via `enum.<VALUE>` in lib/dict.ts when available. */
export function enumLabel(value: string): string {
  const translated = lookup(`enum.${value}`)
  if (translated) return translated
  return value
    .toLowerCase()
    .split("_")
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ")
}

export function toMins(t: string): number {
  const [h, m] = t.split(":").map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}
