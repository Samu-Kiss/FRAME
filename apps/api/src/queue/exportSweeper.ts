import type { PrismaClientType } from "@frame/db"

// ── Stale export sweeper ──────────────────────────────────────
// An ExportJob row can be left QUEUED/PROCESSING forever when:
// - sync mode: the API process crashed mid-render;
// - queued mode: the BullMQ job was evicted, stalled past its limit, or
//   the worker died between attempts.
// Anything non-terminal older than EXPORT_STALE_MS is marked FAILED with
// EXPORT_TIMED_OUT. Runs periodically from the worker and lazily from
// `exports.status` / `exports.list`, so it works without Redis too.

export const EXPORT_STALE_MS = 15 * 60_000
export const EXPORT_TIMED_OUT = "EXPORT_TIMED_OUT"
export const EXPORT_SWEEP_INTERVAL_MS = 60_000

type Db = Pick<PrismaClientType, "exportJob">

export function isStaleExport(row: { status: string; createdAt?: Date | null }, now: number = Date.now()): boolean {
  if (row.status !== "QUEUED" && row.status !== "PROCESSING") return false
  if (!row.createdAt) return false
  return now - new Date(row.createdAt).getTime() > EXPORT_STALE_MS
}

/** Marks stale QUEUED/PROCESSING rows FAILED. Returns how many rows changed. Never throws. */
export async function sweepStaleExportJobs(
  db: Db,
  opts: { projectId?: string; now?: number } = {},
): Promise<number> {
  const now = opts.now ?? Date.now()
  try {
    const res = await db.exportJob.updateMany({
      where: {
        ...(opts.projectId ? { projectId: opts.projectId } : {}),
        status: { in: ["QUEUED", "PROCESSING"] },
        createdAt: { lt: new Date(now - EXPORT_STALE_MS) },
      },
      data: { status: "FAILED", error: EXPORT_TIMED_OUT, completedAt: new Date(now) },
    })
    return res.count
  } catch (err) {
    console.error("[exports] stale sweep failed:", err)
    return 0
  }
}
