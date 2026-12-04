// Standalone export worker (§2.14) — `pnpm --filter @frame/api worker`.
// Deploy alongside the API with EXPORT_WORKER_INLINE=false on the API so
// heavy PDF/PNG renders never share the request-serving process.
import { env } from "./env.js"
import { startExportWorker } from "./queue/exportWorker.js"

if (!env.REDIS_URL) {
  console.error("REDIS_URL is not set — the export worker needs Redis. Exports run synchronously in the API without it.")
  process.exit(1)
}

const worker = startExportWorker()
console.log(`FRAME export worker started (concurrency ${env.EXPORT_WORKER_CONCURRENCY})`)

const shutdown = async (signal: string) => {
  console.log(`[export-worker] ${signal} received, draining…`)
  await worker.close()
  process.exit(0)
}
process.on("SIGINT", () => void shutdown("SIGINT"))
process.on("SIGTERM", () => void shutdown("SIGTERM"))
