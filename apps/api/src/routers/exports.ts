import { TRPCError } from "@trpc/server"
import { z } from "zod"
import { exportRequestSchema } from "@frame/validators"
import { router, projectProcedure, requirePermission } from "../trpc.js"
import { exportAllowed } from "../config/plans.js"
import { assertExportSpec, renderAndUpload, signExportPath } from "../services/exportRunner.js"
import { toTRPCError } from "../services/errors.js"
import { enqueueExport, getExportMode, getQueueJobInfo } from "../queue/exportQueue.js"
import { toExportStatus, type QueueJobInfo } from "../queue/exportStatus.js"
import { sweepStaleExportJobs } from "../queue/exportSweeper.js"

/**
 * `url` present → finished synchronously (no Redis): open it.
 * `url` absent  → queued on BullMQ: poll `exports.status` with `jobId`.
 */
export type ExportRequestResult =
  | { mode: "sync"; jobId: string; url: string; filename: string }
  | { mode: "queued"; jobId: string; url?: undefined; filename?: undefined }

/** Midnight UTC of `now` — the daily quota window is a UTC calendar day. */
export function startOfUtcDay(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

/** Download link for a DONE row: re-signed from storagePath; legacy rows fall back to the stored (possibly expired) URL. */
async function downloadUrl(row: { status: string; storagePath: string | null; fileUrl: string | null }): Promise<string | null> {
  if (row.status !== "DONE") return null
  if (row.storagePath) return (await signExportPath(row.storagePath)) ?? row.fileUrl
  return row.fileUrl
}

/** Members only see download links for their own exports unless they may export themselves. */
const canSeeFile = (ctx: { dbUser: { id: string }; permissions: { isAdmin: boolean; canExport: boolean } }, ownerId: string) =>
  ownerId === ctx.dbUser.id || ctx.permissions.isAdmin || ctx.permissions.canExport

export const exportsRouter = router({
  request: requirePermission("canExport")
    .input(exportRequestSchema)
    .mutation(async ({ ctx, input }): Promise<ExportRequestResult> => {
      // Plan gate: export type (§2.13)
      if (!exportAllowed(ctx.projectPlan, input.type)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "PLAN_LIMIT_EXCEEDED:export_type" })
      }
      const queued = getExportMode() === "queued"
      if (queued) {
        try {
          assertExportSpec(input)
        } catch (err) {
          throw toTRPCError(err)
        }
      }

      // Plan gate: exports per day (§2.14). FAILED rows don't count; the day
      // is a UTC calendar day. Count + create run in one transaction holding
      // a per-user advisory lock, so concurrent requests can't both slip
      // under the limit.
      const limit = ctx.projectLimits.exportsPerDay
      const job = await ctx.prisma.$transaction(async (tx) => {
        if (Number.isFinite(limit)) {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`export-quota:${ctx.dbUser.id}`}, 0))`
          const todayCount = await tx.exportJob.count({
            where: { userId: ctx.dbUser.id, createdAt: { gte: startOfUtcDay() }, status: { not: "FAILED" } },
          })
          if (todayCount >= limit) {
            throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "PLAN_LIMIT_EXCEEDED:exports_per_day" })
          }
        }
        return tx.exportJob.create({
          data: {
            projectId: input.projectId,
            userId: ctx.dbUser.id,
            type: input.type,
            entityId: input.entityId,
            status: queued ? "QUEUED" : "PROCESSING",
          },
        })
      })

      // ── Queued mode (REDIS_URL set) — a worker renders (§2.14) ──
      if (queued) {
        try {
          await enqueueExport({ exportJobId: job.id, format: input.format })
        } catch (err) {
          console.error("[exports] enqueue failed:", err)
          await ctx.prisma.exportJob.update({
            where: { id: job.id },
            data: { status: "FAILED", error: "EXPORT_QUEUE_UNAVAILABLE" },
          })
          throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "EXPORT_QUEUE_UNAVAILABLE" })
        }
        return { mode: "queued", jobId: job.id }
      }

      // ── Sync mode (default, no Redis) — render inside the request ──
      // A crash here leaves the row PROCESSING; the stale sweeper fails it.
      try {
        const { url, filename, storagePath } = await renderAndUpload(input)

        await ctx.prisma.exportJob.update({
          where: { id: job.id },
          data: { status: "DONE", fileUrl: url, storagePath: storagePath ?? null, completedAt: new Date() },
        })

        return { mode: "sync", jobId: job.id, url, filename }
      } catch (err) {
        await ctx.prisma.exportJob.update({
          where: { id: job.id },
          data: { status: "FAILED", error: err instanceof Error ? err.message : "Unknown error" },
        })
        throw toTRPCError(err)
      }
    }),

  // Poll target for queued exports. Membership of `projectId` is enforced by
  // projectProcedure and the job must belong to that project — the job id
  // alone grants nothing, and nothing is read from the job payload.
  status: projectProcedure
    .input(z.object({ jobId: z.string() }))
    .query(async ({ ctx, input }) => {
      await sweepStaleExportJobs(ctx.prisma, { projectId: input.projectId })
      const row = await ctx.prisma.exportJob.findFirst({
        where: { id: input.jobId, projectId: input.projectId },
        select: { status: true, fileUrl: true, storagePath: true, error: true, createdAt: true, userId: true },
      })
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:exportJob" })

      let info: QueueJobInfo | null = null
      if (getExportMode() === "queued" && row.status !== "DONE" && row.status !== "FAILED") {
        info = await getQueueJobInfo(input.jobId).catch((err: unknown) => {
          console.error("[exports] status lookup failed:", err)
          return null
        })
      }
      const visible = canSeeFile(ctx, row.userId)
      const url = visible ? await downloadUrl(row) : null
      const status = toExportStatus({ ...row, fileUrl: url }, visible ? info : info && { ...info, result: null })
      // Someone else's DONE job without file access: report completion, no link.
      if (!visible && row.status === "DONE") return { state: "completed" as const, progress: 100 }
      return status
    }),

  list: projectProcedure.query(async ({ ctx, input }) => {
    await sweepStaleExportJobs(ctx.prisma, { projectId: input.projectId })
    const rows = await ctx.prisma.exportJob.findMany({
      where: { projectId: input.projectId },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { user: { select: { name: true } } },
    })
    return Promise.all(
      rows.map(async ({ storagePath, fileUrl, ...rest }) => ({
        ...rest,
        // Signed on read (stored URLs expire after 1h); hidden for other
        // members' jobs unless the caller can export.
        fileUrl: canSeeFile(ctx, rest.userId) ? await downloadUrl({ status: rest.status, storagePath, fileUrl }) : null,
      })),
    )
  }),
})
