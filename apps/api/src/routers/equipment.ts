import { z } from "zod"
import { equipmentCreateSchema, equipmentUpdateSchema } from "@frame/validators"
import { router, projectProcedure, requirePermission } from "../trpc.js"
import { assertInProject } from "./structure.js"
import { assertAllInProject, uniqueIds } from "../lib/projectScope.js"

// Equipment lives under the camera department's responsibility —
// gated by canEditCameraData (the PermissionSet has no equipment flag).
export const equipmentRouter = router({
  list: projectProcedure.query(async ({ ctx, input }) => {
    return ctx.prisma.equipment.findMany({
      where: { projectId: input.projectId },
      orderBy: [{ type: "asc" }, { name: "asc" }],
      include: {
        assignedTo: { include: { crew: { include: { person: { select: { id: true, name: true } } } } } },
        _count: { select: { shotEquipment: true } },
      },
    })
  }),

  create: requirePermission("canEditCameraData")
    .input(equipmentCreateSchema)
    .mutation(async ({ ctx, input }) => {
      const { projectId, assignedCrewIds: rawCrewIds, availableDates, ...rest } = input
      const assignedCrewIds = uniqueIds(rawCrewIds)
      await assertAllInProject(ctx.prisma, "crew", assignedCrewIds, projectId)
      return ctx.prisma.equipment.create({
        data: {
          projectId,
          ...rest,
          availableDates: availableDates as never,
          assignedTo: assignedCrewIds.length
            ? { create: assignedCrewIds.map((crewId) => ({ crewId })) }
            : undefined,
        },
      })
    }),

  update: requirePermission("canEditCameraData")
    .input(equipmentUpdateSchema)
    .mutation(async ({ ctx, input }) => {
      await assertInProject(ctx.prisma.equipment, input.equipmentId, input.projectId, "equipment")
      const { availableDates, ...rest } = input.data
      const crewIds = input.assignedCrewIds ? uniqueIds(input.assignedCrewIds) : undefined
      await assertAllInProject(ctx.prisma, "crew", crewIds, input.projectId)
      return ctx.prisma.$transaction(async (tx) => {
        const equipment = await tx.equipment.update({
          where: { id: input.equipmentId },
          data: { ...rest, availableDates: availableDates as never },
        })
        if (crewIds) {
          await tx.personEquipment.deleteMany({ where: { equipmentId: input.equipmentId } })
          if (crewIds.length) {
            await tx.personEquipment.createMany({
              data: crewIds.map((crewId) => ({ crewId, equipmentId: input.equipmentId })),
            })
          }
        }
        return equipment
      })
    }),

  delete: requirePermission("canEditCameraData")
    .input(z.object({ projectId: z.string(), equipmentId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await assertInProject(ctx.prisma.equipment, input.equipmentId, input.projectId, "equipment")
      await ctx.prisma.equipment.delete({ where: { id: input.equipmentId } })
      return { ok: true }
    }),
})
