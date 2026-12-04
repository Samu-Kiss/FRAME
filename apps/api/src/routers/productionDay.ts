import { z } from "zod"
import { TRPCError } from "@trpc/server"
import {
  productionDayCreateSchema, productionDayUpdateSchema,
  scheduleBlockCreateSchema, scheduleBlockUpdateSchema,
  crewCallSetSchema, talentCallSetSchema,
} from "@frame/validators"
import { router, projectProcedure, requirePermission } from "../trpc.js"
import { assertInProject } from "./structure.js"
import { assertAllInProject, uniqueIds } from "../lib/projectScope.js"

const dayInclude = {
  locations: { include: { location: true } },
  scheduleBlocks: {
    orderBy: [{ startTime: "asc" as const }, { order: "asc" as const }],
    include: {
      location: { select: { id: true, name: true } },
      shots: { include: { shot: { select: { id: true, shotNumber: true, shotName: true, status: true } } } },
    },
  },
  crewCalls: { include: { person: { select: { id: true, name: true, role: true } } } },
  talentCalls: { include: { person: { select: { id: true, name: true, role: true } } } },
}

export const productionDayRouter = router({
  list: projectProcedure.query(async ({ ctx, input }) => {
    return ctx.prisma.productionDay.findMany({
      where: { projectId: input.projectId },
      orderBy: { date: "asc" },
      include: {
        locations: { include: { location: { select: { id: true, name: true } } } },
        _count: { select: { scheduleBlocks: true, crewCalls: true, talentCalls: true } },
      },
    })
  }),

  get: projectProcedure
    .input(z.object({ projectId: z.string(), productionDayId: z.string() }))
    .query(async ({ ctx, input }) => {
      const day = await ctx.prisma.productionDay.findUnique({
        where: { id: input.productionDayId },
        include: dayInclude,
      })
      if (!day || day.projectId !== input.projectId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:productionDay" })
      }
      return day
    }),

  create: requirePermission("canEditSchedule")
    .input(productionDayCreateSchema)
    .mutation(async ({ ctx, input }) => {
      const locationIds = uniqueIds(input.locationIds)
      await assertAllInProject(ctx.prisma, "location", locationIds, input.projectId)
      try {
        return await ctx.prisma.productionDay.create({
          data: {
            projectId: input.projectId,
            date: new Date(input.date),
            generalCallTime: input.generalCallTime,
            generalNotes: input.generalNotes as never,
            locations: locationIds.length
              ? { create: locationIds.map((locationId) => ({ locationId })) }
              : undefined,
          },
          include: dayInclude,
        })
      } catch (e: unknown) {
        if (typeof e === "object" && e && "code" in e && (e as { code: string }).code === "P2002") {
          throw new TRPCError({ code: "CONFLICT", message: "PRODUCTION_DAY_EXISTS" })
        }
        throw e
      }
    }),

  update: requirePermission("canEditSchedule")
    .input(productionDayUpdateSchema)
    .mutation(async ({ ctx, input }) => {
      await assertInProject(ctx.prisma.productionDay, input.productionDayId, input.projectId, "productionDay")
      const locationIds = input.locationIds ? uniqueIds(input.locationIds) : undefined
      await assertAllInProject(ctx.prisma, "location", locationIds, input.projectId)
      return ctx.prisma.$transaction(async (tx) => {
        const day = await tx.productionDay.update({
          where: { id: input.productionDayId },
          data: {
            ...(input.data.date ? { date: new Date(input.data.date) } : {}),
            generalCallTime: input.data.generalCallTime,
            generalNotes: input.data.generalNotes as never,
            status: input.data.status,
          },
        })
        if (locationIds) {
          await tx.productionDayLocation.deleteMany({ where: { productionDayId: day.id } })
          if (locationIds.length) {
            await tx.productionDayLocation.createMany({
              data: locationIds.map((locationId) => ({ productionDayId: day.id, locationId })),
            })
          }
        }
        return day
      })
    }),

  delete: requirePermission("canEditSchedule")
    .input(z.object({ projectId: z.string(), productionDayId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await assertInProject(ctx.prisma.productionDay, input.productionDayId, input.projectId, "productionDay")
      await ctx.prisma.productionDay.delete({ where: { id: input.productionDayId } })
      return { ok: true }
    }),

  createBlock: requirePermission("canEditSchedule")
    .input(scheduleBlockCreateSchema)
    .mutation(async ({ ctx, input }) => {
      await assertInProject(ctx.prisma.productionDay, input.productionDayId, input.projectId, "productionDay")
      const { projectId: _p, shotIds: rawShotIds, ...data } = input
      const shotIds = uniqueIds(rawShotIds)
      await assertAllInProject(ctx.prisma, "location", [data.locationId], input.projectId)
      await assertAllInProject(ctx.prisma, "shot", shotIds, input.projectId)
      return ctx.prisma.scheduleBlock.create({
        data: {
          ...data,
          shots: shotIds.length ? { create: shotIds.map((shotId) => ({ shotId })) } : undefined,
        },
      })
    }),

  updateBlock: requirePermission("canEditSchedule")
    .input(scheduleBlockUpdateSchema)
    .mutation(async ({ ctx, input }) => {
      const block = await ctx.prisma.scheduleBlock.findUnique({
        where: { id: input.blockId },
        include: { productionDay: { select: { projectId: true } } },
      })
      if (!block || block.productionDay.projectId !== input.projectId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:scheduleBlock" })
      }
      const shotIds = input.shotIds ? uniqueIds(input.shotIds) : undefined
      await assertAllInProject(ctx.prisma, "location", [input.data.locationId], input.projectId)
      await assertAllInProject(ctx.prisma, "shot", shotIds, input.projectId)
      return ctx.prisma.$transaction(async (tx) => {
        const updated = await tx.scheduleBlock.update({
          where: { id: input.blockId },
          data: input.data,
        })
        if (shotIds) {
          await tx.scheduleBlockShot.deleteMany({ where: { scheduleBlockId: input.blockId } })
          if (shotIds.length) {
            await tx.scheduleBlockShot.createMany({
              data: shotIds.map((shotId) => ({ scheduleBlockId: input.blockId, shotId })),
            })
          }
        }
        return updated
      })
    }),

  deleteBlock: requirePermission("canEditSchedule")
    .input(z.object({ projectId: z.string(), blockId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const block = await ctx.prisma.scheduleBlock.findUnique({
        where: { id: input.blockId },
        include: { productionDay: { select: { projectId: true } } },
      })
      if (!block || block.productionDay.projectId !== input.projectId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:scheduleBlock" })
      }
      await ctx.prisma.scheduleBlock.delete({ where: { id: input.blockId } })
      return { ok: true }
    }),

  setCrewCalls: requirePermission("canEditSchedule")
    .input(crewCallSetSchema)
    .mutation(async ({ ctx, input }) => {
      await assertInProject(ctx.prisma.productionDay, input.productionDayId, input.projectId, "productionDay")
      await assertAllInProject(ctx.prisma, "person", input.calls.map((c) => c.personId), input.projectId)
      await ctx.prisma.$transaction([
        ctx.prisma.crewCall.deleteMany({ where: { productionDayId: input.productionDayId } }),
        ctx.prisma.crewCall.createMany({
          data: input.calls.map((c) => ({ productionDayId: input.productionDayId, ...c })),
        }),
      ])
      return { ok: true }
    }),

  setTalentCalls: requirePermission("canEditSchedule")
    .input(talentCallSetSchema)
    .mutation(async ({ ctx, input }) => {
      await assertInProject(ctx.prisma.productionDay, input.productionDayId, input.projectId, "productionDay")
      const calls = input.calls
      await assertAllInProject(ctx.prisma, "person", calls.map((c) => c.personId), input.projectId)
      await ctx.prisma.$transaction([
        ctx.prisma.talentCall.deleteMany({ where: { productionDayId: input.productionDayId } }),
        ctx.prisma.talentCall.createMany({
          data: calls.map((c) => ({ productionDayId: input.productionDayId, ...c })),
        }),
      ])
      return { ok: true }
    }),
})
