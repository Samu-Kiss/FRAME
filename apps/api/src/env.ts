function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required env var: ${name}`)
  return value
}

function int(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === "") return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) throw new Error(`Invalid env var ${name}: expected a positive number`)
  return Math.floor(n)
}

function bool(name: string, fallback: boolean): boolean {
  const raw = process.env[name]?.trim().toLowerCase()
  if (raw === undefined || raw === "") return fallback
  return !["0", "false", "no", "off"].includes(raw)
}

const NODE_ENV = process.env.NODE_ENV ?? "development"

function optional(name: string): string | undefined {
  const value = process.env[name]?.trim()
  return value ? value : undefined
}

export const env = {
  get SUPABASE_URL() { return required("SUPABASE_URL") },
  get SUPABASE_SERVICE_ROLE_KEY() { return required("SUPABASE_SERVICE_ROLE_KEY") },
  STORAGE_BUCKET: process.env.STORAGE_BUCKET ?? "frame-assets",
  PORT: Number(process.env.PORT ?? 3001),
  WEB_ORIGIN: process.env.WEB_ORIGIN ?? "http://localhost:3000",
  NODE_ENV,

  // Rate limiting (lib/rateLimit.ts). Off by default under NODE_ENV=test.
  RATE_LIMIT_ENABLED: bool("RATE_LIMIT_ENABLED", NODE_ENV !== "test"),
  /** Fixed window length shared by all limiters. */
  RATE_LIMIT_WINDOW_MS: int("RATE_LIMIT_WINDOW_MS", 60_000),
  /** General API traffic (tRPC procedure calls + uploads) per user/IP per window. */
  RATE_LIMIT_MAX: int("RATE_LIMIT_MAX", 300),
  /** Expensive endpoints (exports, slate render, upload, breakdown, weather) per endpoint per user/IP per window. */
  RATE_LIMIT_EXPENSIVE_MAX: int("RATE_LIMIT_EXPENSIVE_MAX", 20),

  // Optional AI breakdown (services/breakdownAi.ts). Enabled only when the key
  // is set. Getters so the values are read lazily (and stay out of logs).
  get ANTHROPIC_API_KEY() { return process.env.ANTHROPIC_API_KEY || undefined },
  get ANTHROPIC_MODEL() { return process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5" },
  get ANTHROPIC_TIMEOUT_MS() {
    const ms = Number(process.env.ANTHROPIC_TIMEOUT_MS)
    return Number.isFinite(ms) && ms > 0 ? ms : 60_000
  },

  // ── Export queue (§2.14) — optional ───────────────────────────
  // Unset → exports render synchronously inside the request (local dev default).
  // Set   → exports are enqueued on BullMQ and rendered by a worker.
  get REDIS_URL() { return optional("REDIS_URL") },
  // Run the worker inside the API process (default). Set to "false" when the
  // worker is deployed separately (`pnpm --filter @frame/api worker`).
  get EXPORT_WORKER_INLINE() { return optional("EXPORT_WORKER_INLINE") !== "false" },
  // Concurrent export jobs per worker process.
  get EXPORT_WORKER_CONCURRENCY() {
    const n = Number(optional("EXPORT_WORKER_CONCURRENCY") ?? 2)
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 2
  },
}
