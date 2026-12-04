function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required env var: ${name}`)
  return value
}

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
  NODE_ENV: process.env.NODE_ENV ?? "development",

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
