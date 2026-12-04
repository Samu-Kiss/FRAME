import type { MiddlewareHandler } from "hono"

// In-memory fixed-window rate limiter (single API instance). When the API
// scales horizontally this module is the seam for a Redis-backed store —
// the `consume()` contract stays the same.

export interface RateLimitResult {
  allowed: boolean
  limit: number
  remaining: number
  /** Epoch ms when the current window resets. */
  resetAt: number
  /** Whole seconds until the window resets (≥ 1). */
  retryAfterSec: number
}

export interface RateLimiterOptions {
  /** Max units per key per window. */
  limit: number
  windowMs: number
  /** Hard cap on tracked keys; oldest windows are dropped beyond it. */
  maxKeys?: number
  /** Interval for evicting expired windows. 0 disables the timer. */
  sweepIntervalMs?: number
  /** Injectable clock (tests). */
  now?: () => number
}

interface Bucket {
  count: number
  resetAt: number
}

export class RateLimiter {
  readonly limit: number
  readonly windowMs: number
  private readonly maxKeys: number
  private readonly now: () => number
  private readonly buckets = new Map<string, Bucket>()
  private timer: ReturnType<typeof setInterval> | undefined

  constructor(opts: RateLimiterOptions) {
    if (!(opts.limit > 0)) throw new Error("RateLimiter: limit must be > 0")
    if (!(opts.windowMs > 0)) throw new Error("RateLimiter: windowMs must be > 0")
    this.limit = opts.limit
    this.windowMs = opts.windowMs
    this.maxKeys = opts.maxKeys ?? 100_000
    this.now = opts.now ?? Date.now
    const sweepMs = opts.sweepIntervalMs ?? opts.windowMs
    if (sweepMs > 0) {
      this.timer = setInterval(() => this.sweep(), sweepMs)
      // Never keep the process alive just for housekeeping.
      this.timer.unref?.()
    }
  }

  /** Try to take `cost` units for `key`. Denied requests don't consume. */
  consume(key: string, cost = 1): RateLimitResult {
    const now = this.now()
    let bucket = this.buckets.get(key)
    if (!bucket || bucket.resetAt <= now) {
      if (bucket) this.buckets.delete(key)
      this.ensureCapacity(now)
      bucket = { count: 0, resetAt: now + this.windowMs }
      this.buckets.set(key, bucket)
    }

    const allowed = bucket.count + cost <= this.limit
    if (allowed) bucket.count += cost

    return {
      allowed,
      limit: this.limit,
      remaining: Math.max(0, this.limit - bucket.count),
      resetAt: bucket.resetAt,
      retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)),
    }
  }

  /** Drop expired windows. Returns how many were evicted. */
  sweep(now = this.now()): number {
    let evicted = 0
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key)
        evicted++
      }
    }
    return evicted
  }

  get size(): number {
    return this.buckets.size
  }

  reset(): void {
    this.buckets.clear()
  }

  dispose(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = undefined
    this.buckets.clear()
  }

  private ensureCapacity(now: number) {
    if (this.buckets.size < this.maxKeys) return
    this.sweep(now)
    // Still full (e.g. spoofed-key flood): drop the oldest-inserted windows.
    for (const key of this.buckets.keys()) {
      if (this.buckets.size < this.maxKeys) break
      this.buckets.delete(key)
    }
  }
}

// ── Helpers ────────────────────────────────────────────────────

/**
 * Client IP: first hop of X-Forwarded-For (set by the platform proxy on
 * Railway/Fly/Vercel), then X-Real-IP, then the socket address fallback.
 */
export function clientIp(headers: Headers, fallback?: string): string {
  const xff = headers.get("x-forwarded-for")
  const first = xff?.split(",")[0]?.trim()
  if (first) return first
  const real = headers.get("x-real-ip")?.trim()
  if (real) return real
  return fallback || "unknown"
}

/** Limiter key: authenticated user id when known, otherwise client IP. */
export function rateLimitKey(userId: string | null | undefined, ip: string): string {
  return userId ? `user:${userId}` : `ip:${ip}`
}

/**
 * tRPC procedure paths from a request URL path, e.g.
 * `/trpc/project.list,tasks.list` → ["project.list", "tasks.list"].
 */
export function trpcPaths(pathname: string, prefix = "/trpc/"): string[] {
  const idx = pathname.indexOf(prefix)
  if (idx === -1) return []
  const rest = decodeURIComponent(pathname.slice(idx + prefix.length))
  return rest.split(",").map((p) => p.trim()).filter(Boolean)
}

export function rateLimitHeaders(r: RateLimitResult, now = Date.now()): Record<string, string> {
  const headers: Record<string, string> = {
    "RateLimit-Limit": String(r.limit),
    "RateLimit-Remaining": String(r.remaining),
    "RateLimit-Reset": String(Math.max(0, Math.ceil((r.resetAt - now) / 1000))),
  }
  if (!r.allowed) headers["Retry-After"] = String(r.retryAfterSec)
  return headers
}

/** Message the web client maps to friendly copy (apps/web/lib/errors.ts). */
export const RATE_LIMITED = "RATE_LIMITED"

/**
 * A tRPC-shaped 429 body (superjson envelope) so the tRPC client surfaces a
 * normal TRPCClientError with message RATE_LIMITED for every call in a batch.
 */
export function trpcRateLimitBody(paths: string[], batched: boolean) {
  const one = (path: string) => ({
    error: {
      json: {
        message: RATE_LIMITED,
        code: -32029,
        data: { code: "TOO_MANY_REQUESTS", httpStatus: 429, path },
      },
    },
  })
  if (batched) return (paths.length ? paths : [""]).map(one)
  return one(paths[0] ?? "")
}

// ── Hono middleware ────────────────────────────────────────────

export interface RateLimitMiddlewareOptions {
  limiter: RateLimiter
  /** Resolve the limiter key for this request. */
  key: (c: Parameters<MiddlewareHandler>[0]) => string
  /** Units charged per request (default 1). */
  cost?: (c: Parameters<MiddlewareHandler>[0]) => number
  /** Body for 429 responses (default `{ error: "RATE_LIMITED" }`). */
  body?: (c: Parameters<MiddlewareHandler>[0]) => unknown
  enabled?: boolean
}

export function rateLimit(opts: RateLimitMiddlewareOptions): MiddlewareHandler {
  return async (c, next) => {
    if (opts.enabled === false || c.req.method === "OPTIONS") return next()

    const result = opts.limiter.consume(opts.key(c), opts.cost?.(c) ?? 1)
    const headers = rateLimitHeaders(result)

    if (!result.allowed) {
      for (const [k, v] of Object.entries(headers)) c.header(k, v)
      return c.json((opts.body?.(c) ?? { error: RATE_LIMITED }) as object, 429)
    }

    await next()
    for (const [k, v] of Object.entries(headers)) c.header(k, v)
  }
}
