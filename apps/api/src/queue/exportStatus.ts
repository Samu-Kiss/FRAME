import type { ExportJobStatus } from "@frame/db"
import { EXPORT_TIMED_OUT, isStaleExport } from "./exportSweeper.js"

/** Client-facing state of an export job (polled via `exports.status`). */
export type ExportStatusState = "queued" | "active" | "completed" | "failed"

export interface ExportStatus {
  state: ExportStatusState
  progress: number // 0–100
  url?: string
  filename?: string
  error?: string
}

/** Snapshot of the BullMQ side of a job — null when the job is gone or the queue is off. */
export interface QueueJobInfo {
  state: string // BullMQ JobState | "unknown"
  progress: number
  failedReason?: string
  result?: { url?: string; filename?: string } | null
}

export interface ExportJobRow {
  status: ExportJobStatus
  /** The URL to hand out — callers sign `storagePath` on read and pass it here. */
  fileUrl: string | null
  error: string | null
  createdAt?: Date | null
}

const clampProgress = (n: number) => (Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 0)

/**
 * Merges the durable ExportJob row (source of truth for terminal states) with
 * the live BullMQ job (source of progress while running). Pure — unit tested.
 */
export function toExportStatus(row: ExportJobRow, info: QueueJobInfo | null, now: number = Date.now()): ExportStatus {
  // Terminal states always come from the DB: BullMQ removes finished jobs.
  if (row.status === "DONE" && row.fileUrl) {
    return { state: "completed", progress: 100, url: row.fileUrl, filename: info?.result?.filename }
  }
  if (row.status === "FAILED") {
    return { state: "failed", progress: 0, error: row.error ?? info?.failedReason ?? "EXPORT_FAILED" }
  }

  if (info) {
    switch (info.state) {
      case "completed":
        // Worker finished but the row write hasn't landed yet (or was lost).
        if (info.result?.url) {
          return { state: "completed", progress: 100, url: info.result.url, filename: info.result.filename }
        }
        return { state: "active", progress: 99 }
      case "failed":
        return { state: "failed", progress: 0, error: info.failedReason ?? "EXPORT_FAILED" }
      case "active":
        return { state: "active", progress: clampProgress(info.progress) }
      default:
        // waiting / delayed (retry backoff) / prioritized / waiting-children / unknown
        return { state: "queued", progress: clampProgress(info.progress) }
    }
  }

  // No queue info: sync mode, or the queued job was evicted before finishing.
  // A stale row will never progress — report it failed instead of spinning forever.
  if (isStaleExport(row, now)) return { state: "failed", progress: 0, error: EXPORT_TIMED_OUT }
  return row.status === "PROCESSING" ? { state: "active", progress: 0 } : { state: "queued", progress: 0 }
}
