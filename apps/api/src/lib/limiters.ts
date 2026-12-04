import { RateLimiter } from "./rateLimit.js"
import { env } from "../env.js"

// Process-wide limiter instances, configured from env (see env.ts).

/**
 * Procedures that hit Puppeteer/React-PDF, external APIs or heavy parsing.
 * Each gets its own bucket per user/IP (so a page full of weather badges
 * can't starve exports). Slate PNG/PDF rendering runs through
 * `exports.request`.
 */
export const EXPENSIVE_PROCEDURES: ReadonlySet<string> = new Set([
  "exports.request",
  "breakdown.preview",
  "breakdown.previewAi",
  "breakdown.applyBreakdown",
  "weather.forecast",
])

export const generalLimiter = new RateLimiter({
  limit: env.RATE_LIMIT_MAX,
  windowMs: env.RATE_LIMIT_WINDOW_MS,
})

/**
 * Per-IP request budget checked BEFORE token verification (which can call
 * Supabase GoTrue), so floods of bogus tokens are throttled cheaply. Sized
 * well above the per-user budget to tolerate offices behind one NAT.
 */
export const ipLimiter = new RateLimiter({
  limit: env.RATE_LIMIT_IP_MAX,
  windowMs: env.RATE_LIMIT_WINDOW_MS,
})

export const expensiveLimiter = new RateLimiter({
  limit: env.RATE_LIMIT_EXPENSIVE_MAX,
  windowMs: env.RATE_LIMIT_WINDOW_MS,
})
