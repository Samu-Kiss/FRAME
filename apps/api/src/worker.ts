// Standalone export worker (§2.14) — `pnpm --filter @frame/api worker`.
// Deploy alongside the API with EXPORT_WORKER_INLINE=false on the API so
// heavy PDF/PNG renders never share the request-serving process.
import { prisma } from "@frame/db"
import { env } from "./env.js"
import { startExportWorker } from "./queue/exportWorker.js"
import { closeExportQueue } from "./queue/exportQueue.js"
import { installLifecycle } from "./lib/lifecycle.js"

if (!env.REDIS_URL) {
  console.error("REDIS_URL is not set — the export worker needs Redis. Exports run synchronously in the API without it.")
  process.exit(1)
}

const worker = startExportWorker()
console.log(`FRAME export worker started (concurrency ${env.EXPORT_WORKER_CONCURRENCY})`)

installLifecycle({
  name: "export-worker",
  steps: () => [
    // Waits for in-flight jobs to finish (bounded by the force-exit timer).
    { name: "BullMQ worker", close: () => worker.close() },
    { name: "export queue", close: () => closeExportQueue() },
    { name: "prisma", close: () => prisma.$disconnect() },
  ],
})
