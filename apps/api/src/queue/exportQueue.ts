import { Queue, type JobsOptions } from "bullmq"
import { env } from "../env.js"
import type { ExportFormat, ExportResult } from "../services/exportRunner.js"
import type { QueueJobInfo } from "./exportStatus.js"

// ── Async export queue (§2.14) ─────────────────────────────────
// Optional: with REDIS_URL unset the API keeps rendering exports synchronously
// inside the request. With it set, `exports.request` enqueues here and a
// BullMQ worker (inline or standalone — see exportWorker.ts) renders.

export const EXPORT_QUEUE_NAME = "frame-exports"
export const EXPORT_JOB_NAME = "render"

/**
 * Job payload — ids only. Everything else (project, type, entity, requester)
 * is re-read from the ExportJob row by the worker, never trusted from Redis.
 */
export interface ExportJobPayload {
  exportJobId: string
  format: ExportFormat
}

export type ExportMode = "sync" | "queued"

export function getExportMode(redisUrl: string | undefined = env.REDIS_URL): ExportMode {
  return redisUrl ? "queued" : "sync"
}

export const EXPORT_JOB_OPTIONS = {
  attempts: 3,
  backoff: { type: "exponential", delay: 5_000 }, // 5s, 10s
  removeOnComplete: { age: 60 * 60, count: 1_000 }, // keep ≤1h (matches signed URL TTL)
  removeOnFail: { age: 7 * 24 * 60 * 60, count: 5_000 }, // keep failures a week for debugging
} satisfies JobsOptions

/** BullMQ connection options. Workers require maxRetriesPerRequest: null. */
export function redisConnection(url: string) {
  return { url, maxRetriesPerRequest: null }
}

let queue: Queue<ExportJobPayload, ExportResult> | null = null

export function getExportQueue(): Queue<ExportJobPayload, ExportResult> {
  const url = env.REDIS_URL
  if (!url) throw new Error("REDIS_URL is not set — export queue disabled")
  queue ??= new Queue<ExportJobPayload, ExportResult>(EXPORT_QUEUE_NAME, {
    connection: redisConnection(url),
    defaultJobOptions: EXPORT_JOB_OPTIONS,
  })
  return queue
}

/** Enqueues a render. The BullMQ job id IS the ExportJob row id (one id end to end). */
export async function enqueueExport(payload: ExportJobPayload): Promise<string> {
  const job = await getExportQueue().add(EXPORT_JOB_NAME, payload, {
    ...EXPORT_JOB_OPTIONS,
    jobId: payload.exportJobId,
  })
  return job.id ?? payload.exportJobId
}

/** Reads the live BullMQ job; null when it was removed or never existed. */
export async function getQueueJobInfo(jobId: string): Promise<QueueJobInfo | null> {
  const job = await getExportQueue().getJob(jobId)
  if (!job) return null
  const state = await job.getState()
  return {
    state,
    progress: typeof job.progress === "number" ? job.progress : 0,
    failedReason: job.failedReason || undefined,
    result: job.returnvalue ?? null,
  }
}

export async function closeExportQueue(): Promise<void> {
  if (!queue) return
  const q = queue
  queue = null
  await q.close()
}
