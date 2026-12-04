function required(name: string): string {
  const value = process.env[name]
  if (!value) throw new Error(`Missing required env var: ${name}`)
  return value
}

export const env = {
  get SUPABASE_URL() { return required("SUPABASE_URL") },
  get SUPABASE_SERVICE_ROLE_KEY() { return required("SUPABASE_SERVICE_ROLE_KEY") },
  STORAGE_BUCKET: process.env.STORAGE_BUCKET ?? "frame-assets",
  PORT: Number(process.env.PORT ?? 3001),
  WEB_ORIGIN: process.env.WEB_ORIGIN ?? "http://localhost:3000",
  NODE_ENV: process.env.NODE_ENV ?? "development",
  // Optional AI breakdown (services/breakdownAi.ts). Enabled only when the key
  // is set. Getters so the values are read lazily (and stay out of logs).
  get ANTHROPIC_API_KEY() { return process.env.ANTHROPIC_API_KEY || undefined },
  get ANTHROPIC_MODEL() { return process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5" },
  get ANTHROPIC_TIMEOUT_MS() {
    const ms = Number(process.env.ANTHROPIC_TIMEOUT_MS)
    return Number.isFinite(ms) && ms > 0 ? ms : 60_000
  },
}
