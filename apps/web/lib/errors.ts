// Maps semantic API error codes (§2.17) to UI copy.
const UI_MESSAGES: Record<string, string> = {
  "PLAN_LIMIT_EXCEEDED:active_projects":
    "You reached your plan's active project limit. Archive a project or upgrade to Pro.",
  "PLAN_LIMIT_EXCEEDED:collaborators":
    "You reached your plan's collaborator limit. Upgrade to add more members.",
  "PLAN_LIMIT_EXCEEDED:export_type": "This export format is not included in your plan.",
  "PLAN_LIMIT_EXCEEDED:exports_per_day": "You reached today's export limit for your plan.",
  "PLAN_LIMIT_EXCEEDED:ai_breakdown": "The AI breakdown is included in the Pro and Team plans.",
  "PLAN_LIMIT_EXCEEDED:storage": "The project owner's plan has no storage left. Delete files or upgrade.",
  PAYLOAD_TOO_LARGE: "That's too large to upload (images up to 20 MB).",
  IMAGES_ONLY: "Only PNG, JPEG, WebP and GIF images are supported.",
  NOT_A_MEMBER: "You are not a member of this project.",
  PRODUCTION_DAY_EXISTS: "A production day already exists for that date.",
  CANNOT_REMOVE_OWNER: "The project owner cannot be removed.",
  RATE_LIMITED: "You're going a bit fast. Please wait a moment and try again.",
  EXPORT_QUEUE_UNAVAILABLE: "The export service is unavailable right now. Please try again shortly.",
  EXPORT_FAILED: "The export failed. Please try again.",
  EXPORT_TIMED_OUT: "The export took too long and was cancelled. Please try again.",
  "ENTITY_NOT_FOUND:exportJob": "That export could not be found.",
  "ENTITY_REQUIRED:productionDay": "Select a production day first.",
  "ENTITY_REQUIRED:shot": "Select a shot first.",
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

export function parseApiError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  if (UI_MESSAGES[message]) return UI_MESSAGES[message]
  if (isRateLimited(error)) return UI_MESSAGES.RATE_LIMITED!
  if (message.startsWith("MISSING_PERMISSION:")) {
    return "You don't have permission to do that in this project."
  }
  if (message.startsWith("ENTITY_NOT_FOUND:")) {
    return "That item no longer exists — it may have been deleted."
  }
  if (message === "UNAUTHORIZED") return "Your session expired. Please log in again."
  return "Something went wrong. Please try again."
}

export function isPlanLimit(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.startsWith("PLAN_LIMIT_EXCEEDED")
}
