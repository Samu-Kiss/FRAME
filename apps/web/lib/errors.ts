import { type Lang, getLang, lookup } from "./i18n-core"

// Maps semantic API error codes (§2.17) to UI copy. The copy itself lives in
// lib/dict.ts under `error.<CODE>` so it is translated (EN + ES).
const KNOWN_CODES = new Set([
  "PLAN_LIMIT_EXCEEDED:active_projects",
  "PLAN_LIMIT_EXCEEDED:collaborators",
  "PLAN_LIMIT_EXCEEDED:export_type",
  "PLAN_LIMIT_EXCEEDED:exports_per_day",
  "PLAN_LIMIT_EXCEEDED:ai_breakdown",
  "NOT_A_MEMBER",
  "PRODUCTION_DAY_EXISTS",
  "CANNOT_REMOVE_OWNER",
  "RATE_LIMITED",
  "EXPORT_QUEUE_UNAVAILABLE",
  "EXPORT_FAILED",
  "ENTITY_NOT_FOUND:exportJob",
  "ENTITY_NOT_FOUND:project",
  "ENTITY_REQUIRED:productionDay",
  "ENTITY_REQUIRED:shot",
  "UNAUTHORIZED",
  "UPLOAD_FAILED",
  "PLAN_LIMIT_EXCEEDED:storage",
  "PLAN_LIMIT_EXCEEDED:slate_generator",
  "PAYLOAD_TOO_LARGE",
  "IMAGES_ONLY",
  "INVALID_SCOPE",
  "EXPORT_TIMED_OUT",
  "CANNOT_ESCALATE",
  "CANNOT_MODIFY_OWNER",
  "CANNOT_EDIT_SELF",
])

function msg(code: string, lang: Lang): string {
  return lookup(`error.${code}`, lang) ?? lookup("error.generic", lang) ?? "Something went wrong. Please try again."
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

// API rate limiter → HTTP 429 (tRPC code TOO_MANY_REQUESTS). Plan limits also
// use that code but carry their own PLAN_LIMIT_EXCEEDED:* message, which is
// matched first.
export function isRateLimited(error: unknown): boolean {
  if (error instanceof Error && error.message === "RATE_LIMITED") return true
  const e = error as {
    data?: { httpStatus?: number }
    meta?: { response?: { status?: number } }
  } | null
  return e?.data?.httpStatus === 429 || e?.meta?.response?.status === 429
}

/**
 * Human-readable, translated message for an API error.
 * `lang` defaults to the language currently shown in the UI.
 */
export function parseApiError(error: unknown, lang: Lang = getLang()): string {
  const message = messageOf(error)
  if (KNOWN_CODES.has(message)) return msg(message, lang)
  if (isRateLimited(error)) return msg("RATE_LIMITED", lang)
  if (message.startsWith("MISSING_PERMISSION:")) return msg("MISSING_PERMISSION", lang)
  if (message.startsWith("ENTITY_NOT_FOUND:")) return msg("ENTITY_NOT_FOUND", lang)
  if (message.startsWith("ENTITY_NOT_IN_PROJECT:")) return msg("ENTITY_NOT_IN_PROJECT", lang)
  if (message.startsWith("PLAN_LIMIT_EXCEEDED")) return msg("PLAN_LIMIT_EXCEEDED", lang)
  if (isNetworkError(error)) return msg("NETWORK", lang)
  return msg("generic", lang)
}

export function isPlanLimit(error: unknown): boolean {
  return messageOf(error).startsWith("PLAN_LIMIT_EXCEEDED")
}

/** The project doesn't exist or the user can't see it → show "not found". */
export function isProjectAccessError(error: unknown): boolean {
  const message = messageOf(error)
  return message === "NOT_A_MEMBER" || message === "ENTITY_NOT_FOUND:project"
}

/** fetch() failed before reaching the API (offline, DNS, CORS…). */
export function isNetworkError(error: unknown): boolean {
  const message = messageOf(error)
  return /Failed to fetch|NetworkError|Load failed|network/i.test(message)
}
