// Process configuration. Every value is parsed strictly: a malformed number
// or boolean throws at boot instead of silently falling back to a default.

function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required env var: ${name}`)
  return value
}

function optional(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value ? value : undefined
}

function number(name: string, fallback: number, min: number): number {
  const raw = optional(name)
  if (raw === undefined) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < min) {
    throw new Error(`Invalid env var ${name}=${JSON.stringify(raw)}: expected an integer ≥ ${min}`)
  }
  return n
}

/** Positive integer (≥ 1). */
export function int(name: string, fallback: number): number {
  return number(name, fallback, 1)
}

/** Non-negative integer (≥ 0). */
export function nonNegInt(name: string, fallback: number): number {
  return number(name, fallback, 0)
}

const TRUE = ["1", "true", "yes", "on"]
const FALSE = ["0", "false", "no", "off"]

export function bool(name: string, fallback: boolean): boolean {
  const raw = optional(name)?.toLowerCase()
  if (raw === undefined) return fallback
  if (TRUE.includes(raw)) return true
  if (FALSE.includes(raw)) return false
  throw new Error(`Invalid env var ${name}=${JSON.stringify(raw)}: expected true/false`)
}

function oneOf<T extends string>(name: string, values: readonly T[], fallback: T): T {
  const raw = optional(name)?.toLowerCase()
  if (raw === undefined) return fallback
  if ((values as readonly string[]).includes(raw)) return raw as T
  throw new Error(`Invalid env var ${name}=${JSON.stringify(raw)}: expected one of ${values.join(", ")}`)
}

const NODE_ENV = process.env.NODE_ENV ?? "development"
const IS_PRODUCTION = NODE_ENV === "production"

/** Local web dev servers — CORS-allowed only outside production. */
const DEV_ORIGINS = ["http://localhost:4000", "http://127.0.0.1:4000", "http://localhost:3000", "http://127.0.0.1:3000"]

function webOrigins(): string[] {
  const raw = optional("WEB_ORIGIN")
  if (!raw && IS_PRODUCTION) throw new Error("Missing required env var: WEB_ORIGIN (required when NODE_ENV=production)")
  const configured = (raw ?? "http://localhost:4000").split(",").map((o) => o.trim().replace(/\/+$/, "")).filter(Boolean)
  return [...new Set(IS_PRODUCTION ? configured : [...configured, ...DEV_ORIGINS])]
}

const WEB_ORIGINS = webOrigins()

// Eagerly validate the lazily-read numeric/boolean vars so typos fail at boot.
int("ANTHROPIC_TIMEOUT_MS", 60_000)
int("EXPORT_WORKER_CONCURRENCY", 2)
bool("EXPORT_WORKER_INLINE", true)

export const env = {
  get SUPABASE_URL() { return required("SUPABASE_URL") },
  get SUPABASE_SERVICE_ROLE_KEY() { return required("SUPABASE_SERVICE_ROLE_KEY") },
  STORAGE_BUCKET: process.env.STORAGE_BUCKET ?? "frame-assets",
  PORT: int("PORT", 4001),
  /** First configured web origin (used for links back to the app). */
  WEB_ORIGIN: WEB_ORIGINS[0]!,
  /** CORS allowlist: WEB_ORIGIN (comma-separated) + localhost dev servers outside production. */
  CORS_ORIGINS: WEB_ORIGINS,
  NODE_ENV,
  IS_PRODUCTION,

  // Rate limiting (lib/rateLimit.ts). Off by default under NODE_ENV=test.
  RATE_LIMIT_ENABLED: bool("RATE_LIMIT_ENABLED", NODE_ENV !== "test"),
  /** Fixed window length shared by all limiters. */
  RATE_LIMIT_WINDOW_MS: int("RATE_LIMIT_WINDOW_MS", 60_000),
  /** General API traffic (tRPC procedure calls + uploads) per user/IP per window. */
  RATE_LIMIT_MAX: int("RATE_LIMIT_MAX", 300),
  /** Expensive endpoints (exports, slate render, upload, breakdown, weather) per endpoint per user/IP per window. */
  RATE_LIMIT_EXPENSIVE_MAX: int("RATE_LIMIT_EXPENSIVE_MAX", 20),
  /** Requests per client IP per window, counted BEFORE token verification. */
  RATE_LIMIT_IP_MAX: int("RATE_LIMIT_IP_MAX", 1200),

  // Client IP resolution (lib/rateLimit.ts clientIp). Defaults trust nothing:
  // the socket address is used and X-Forwarded-For is ignored.
  /** Number of reverse proxies in front of the API that append to X-Forwarded-For. */
  TRUST_PROXY_HOPS: nonNegInt("TRUST_PROXY_HOPS", 0),
  /** "fly" → trust the Fly-Client-IP header set by Fly's edge. */
  TRUST_PROXY: oneOf("TRUST_PROXY", ["none", "fly"] as const, "none"),

  /** Verified-token cache TTL (lib/authCache.ts). 0 disables caching. */
  AUTH_CACHE_TTL_MS: nonNegInt("AUTH_CACHE_TTL_MS", 60_000),

  // Optional AI breakdown (services/breakdownAi.ts). Enabled only when the key
  // is set. Getters so the values are read lazily (and stay out of logs).
  get ANTHROPIC_API_KEY() { return process.env.ANTHROPIC_API_KEY || undefined },
  get ANTHROPIC_MODEL() { return process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5" },
  get ANTHROPIC_TIMEOUT_MS() { return int("ANTHROPIC_TIMEOUT_MS", 60_000) },

  // ── Export queue (§2.14) — optional ───────────────────────────
  // Unset → exports render synchronously inside the request (local dev default).
  // Set   → exports are enqueued on BullMQ and rendered by a worker.
  get REDIS_URL() { return optional("REDIS_URL") },
  // Run the worker inside the API process (default). Set to "false" when the
  // worker is deployed separately (`pnpm --filter @frame/api worker`).
  get EXPORT_WORKER_INLINE() { return bool("EXPORT_WORKER_INLINE", true) },
  // Concurrent export jobs per worker process.
  get EXPORT_WORKER_CONCURRENCY() { return int("EXPORT_WORKER_CONCURRENCY", 2) },
}
