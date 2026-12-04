import { TRPCError } from "@trpc/server"
import { z } from "zod"
import { exportRequestSchema } from "@frame/validators"
import { router, projectProcedure, requirePermission } from "../trpc.js"
import { exportAllowed } from "../config/plans.js"
import { assertExportSpec, renderAndUpload } from "../services/exportRunner.js"
import { enqueueExport, getExportMode, getQueueJobInfo } from "../queue/exportQueue.js"
import { toExportStatus, type QueueJobInfo } from "../queue/exportStatus.js"

/**
 * `url` present → finished synchronously (no Redis): open it.
 * `url` absent  → queued on BullMQ: poll `exports.status` with `jobId`.
 */
export type ExportRequestResult =
  | { mode: "sync"; jobId: string; url: string; filename: string }
  | { mode: "queued"; jobId: string; url?: undefined; filename?: undefined }

export const exportsRouter = router({
  request: requirePermission("canExport")
    .input(exportRequestSchema)
    .mutation(async ({ ctx, input }): Promise<ExportRequestResult> => {
      // Plan gate: export type (§2.13)
      if (!exportAllowed(ctx.plan, input.type)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "PLAN_LIMIT_EXCEEDED:export_type" })
      }
      // Plan gate: exports per day (§2.14)
      const startOfDay = new Date()
      startOfDay.setHours(0, 0, 0, 0)
      const todayCount = await ctx.prisma.exportJob.count({
        where: { userId: ctx.dbUser.id, createdAt: { gte: startOfDay } },
      })
      if (todayCount >= ctx.limits.exportsPerDay) {
        throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "PLAN_LIMIT_EXCEEDED:exports_per_day" })
      }

      // ── Queued mode (REDIS_URL set) — a worker renders (§2.14) ──
      if (getExportMode() === "queued") {
        assertExportSpec(input)
        const job = await ctx.prisma.exportJob.create({
          data: {
            projectId: input.projectId,
            userId: ctx.dbUser.id,
            type: input.type,
            entityId: input.entityId,
            status: "QUEUED",
          },
        })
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
      const job = await ctx.prisma.exportJob.create({
        data: {
          projectId: input.projectId,
          userId: ctx.dbUser.id,
          type: input.type,
          entityId: input.entityId,
          status: "PROCESSING",
        },
      })

      try {
        const { url, filename } = await renderAndUpload(input)

        await ctx.prisma.exportJob.update({
          where: { id: job.id },
          data: { status: "DONE", fileUrl: url, completedAt: new Date() },
        })

        return { mode: "sync", jobId: job.id, url, filename }
      } catch (err) {
        await ctx.prisma.exportJob.update({
          where: { id: job.id },
          data: { status: "FAILED", error: err instanceof Error ? err.message : "Unknown error" },
        })
        throw err
      }
    }),

  // Poll target for queued exports. Membership of `projectId` is enforced by
  // projectProcedure and the job must belong to that project — the job id
  // alone grants nothing, and nothing is read from the job payload.
  status: projectProcedure
    .input(z.object({ jobId: z.string() }))
    .query(async ({ ctx, input }) => {
      const row = await ctx.prisma.exportJob.findFirst({
        where: { id: input.jobId, projectId: input.projectId },
        select: { status: true, fileUrl: true, error: true },
      })
      if (!row) throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:exportJob" })

      let info: QueueJobInfo | null = null
      if (getExportMode() === "queued" && row.status !== "DONE" && row.status !== "FAILED") {
        info = await getQueueJobInfo(input.jobId).catch((err: unknown) => {
          console.error("[exports] status lookup failed:", err)
          return null
        })
      }
      return toExportStatus(row, info)
    }),

  list: projectProcedure.query(async ({ ctx, input }) => {
    return ctx.prisma.exportJob.findMany({
      where: { projectId: input.projectId },
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { user: { select: { name: true } } },
    })
  }),
})
