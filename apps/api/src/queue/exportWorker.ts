import { UnrecoverableError, Worker, type Job } from "bullmq"
import { prisma as defaultPrisma } from "@frame/db"
import { permissionSetSchema } from "@frame/validators"
import { env } from "../env.js"
import { renderAndUpload, type ExportResult } from "../services/exportRunner.js"
import { isPermanentError } from "../services/errors.js"
import { EXPORT_QUEUE_NAME, getQueueJobInfo, redisConnection, type ExportJobPayload } from "./exportQueue.js"
import { EXPORT_SWEEP_INTERVAL_MS, sweepStaleExportJobs } from "./exportSweeper.js"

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
  // Already terminal (e.g. swept as EXPORT_TIMED_OUT while waiting): the
  // user was told it failed — don't render behind their back.
  if (row.status === "DONE" || row.status === "FAILED") {
    throw new UnrecoverableError(`EXPORT_JOB_ALREADY_${row.status}`)
  }

  const fail = async (message: string) => {
    await db.exportJob.update({
      where: { id: row.id },
      data: { status: "FAILED", error: message, completedAt: new Date() },
    })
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
      data: {
        status: "DONE",
        fileUrl: result.url,
        storagePath: result.storagePath ?? null,
        error: null,
        completedAt: new Date(),
      },
    })
    return result
  } catch (err) {
    // DomainError.permanent / TRPCError (bad entity, unknown type, renderer
    // missing) will never succeed — don't retry.
    const permanent = isPermanentError(err)
    const lastAttempt = job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
    if (permanent || lastAttempt) await fail(errorMessage(err))
    if (permanent) throw new UnrecoverableError(errorMessage(err))
    throw err
  }
}

/**
 * Worker `failed` handler. When BullMQ gives up on a job for good
 * (unrecoverable, attempts exhausted), make sure the row is FAILED even if
 * processExportJob never got to write it (DB error, crash before the catch).
 * Guarded on non-terminal status so a DONE row is never clobbered.
 */
export async function markJobFailed(
  job: Pick<Job<ExportJobPayload>, "data" | "attemptsMade" | "opts" | "finishedOn"> | undefined,
  err: Error,
  db: Pick<Db, "exportJob"> = defaultPrisma,
): Promise<boolean> {
  if (!job?.data?.exportJobId) return false
  const final =
    err.name === "UnrecoverableError" ||
    typeof job.finishedOn === "number" ||
    job.attemptsMade >= (job.opts.attempts ?? 1)
  if (!final) return false
  try {
    const res = await db.exportJob.updateMany({
      where: { id: job.data.exportJobId, status: { in: ["QUEUED", "PROCESSING"] } },
      data: { status: "FAILED", error: err.message || "EXPORT_FAILED", completedAt: new Date() },
    })
    return res.count > 0
  } catch (e) {
    console.error("[export-worker] could not mark job FAILED:", e)
    return false
  }
}

/** Starts a BullMQ worker for exports (+ the periodic stale sweeper). Requires REDIS_URL. */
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
    void markJobFailed(job, err)
  })
  // A job that stalls past maxStalledCount is failed inside Redis without a
  // `failed` event on this worker — check its state and sync the row.
  worker.on("stalled", (jobId) => {
    void getQueueJobInfo(jobId)
      .then(async (info) => {
        if (info?.state !== "failed") return
        await defaultPrisma.exportJob.updateMany({
          where: { id: jobId, status: { in: ["QUEUED", "PROCESSING"] } },
          data: { status: "FAILED", error: info.failedReason ?? "EXPORT_STALLED", completedAt: new Date() },
        })
      })
      .catch((e: unknown) => console.error("[export-worker] stalled sync failed:", e))
  })
  worker.on("error", (err) => console.error("[export-worker] error:", err))

  // Periodic sweep of rows whose BullMQ job is gone (evicted / lost).
  void sweepStaleExportJobs(defaultPrisma)
  const sweep = setInterval(() => void sweepStaleExportJobs(defaultPrisma), EXPORT_SWEEP_INTERVAL_MS)
  sweep.unref?.()
  worker.on("closed", () => clearInterval(sweep))
  return worker
}
