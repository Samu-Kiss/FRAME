import { TRPCError } from "@trpc/server"
import { UnrecoverableError, Worker, type Job } from "bullmq"
import { prisma as defaultPrisma } from "@frame/db"
import { permissionSetSchema } from "@frame/validators"
import { env } from "../env.js"
import { renderAndUpload, type ExportResult } from "../services/exportRunner.js"
import { EXPORT_QUEUE_NAME, redisConnection, type ExportJobPayload } from "./exportQueue.js"

type Db = Pick<typeof defaultPrisma, "exportJob" | "projectMember">

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Unknown error")

/**
 * Processes one queued export. The payload only carries ids; the export spec
 * and requester come from the ExportJob row, and the requester's export
 * permission is re-checked here (it may have been revoked since enqueueing).
 */
export async function processExportJob(
  job: Pick<Job<ExportJobPayload>, "data" | "attemptsMade" | "opts" | "updateProgress">,
  db: Db = defaultPrisma,
): Promise<ExportResult> {
  const row = await db.exportJob.findUnique({ where: { id: job.data.exportJobId } })
  if (!row) throw new UnrecoverableError("EXPORT_JOB_NOT_FOUND")

  const fail = async (message: string) => {
    await db.exportJob.update({ where: { id: row.id }, data: { status: "FAILED", error: message } })
  }

  const membership = await db.projectMember.findUnique({
    where: { projectId_userId: { projectId: row.projectId, userId: row.userId } },
  })
  const perms = permissionSetSchema.safeParse(membership?.permissions)
  const mayExport = !!membership && (membership.isAdmin || (perms.success && (perms.data.isAdmin || perms.data.canExport)))
  if (!mayExport) {
    await fail("MISSING_PERMISSION:canExport")
    throw new UnrecoverableError("MISSING_PERMISSION:canExport")
  }

  await db.exportJob.update({ where: { id: row.id }, data: { status: "PROCESSING" } })

  try {
    const result = await renderAndUpload(
      { projectId: row.projectId, type: row.type, entityId: row.entityId, format: job.data.format },
      (pct) => job.updateProgress(pct),
    )
    await db.exportJob.update({
      where: { id: row.id },
      data: { status: "DONE", fileUrl: result.url, error: null, completedAt: new Date() },
    })
    return result
  } catch (err) {
    // Validation errors (bad entity, unknown type) will never succeed — don't retry.
    const permanent = err instanceof TRPCError
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
    if (permanent || lastAttempt) await fail(errorMessage(err))
    if (permanent) throw new UnrecoverableError(errorMessage(err))
    throw err
  }
}

/** Starts a BullMQ worker for exports. Requires REDIS_URL. */
export function startExportWorker(): Worker<ExportJobPayload, ExportResult> {
  const url = env.REDIS_URL
  if (!url) throw new Error("REDIS_URL is not set — cannot start the export worker")

  const worker = new Worker<ExportJobPayload, ExportResult>(
    EXPORT_QUEUE_NAME,
    (job) => processExportJob(job),
    { connection: redisConnection(url), concurrency: env.EXPORT_WORKER_CONCURRENCY },
  )
  worker.on("failed", (job, err) => {
    console.error(`[export-worker] job ${job?.id ?? "?"} failed (attempt ${job?.attemptsMade ?? "?"}): ${err.message}`)
  })
  worker.on("error", (err) => console.error("[export-worker] error:", err))
  return worker
}
