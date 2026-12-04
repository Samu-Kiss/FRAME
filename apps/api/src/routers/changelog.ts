import { z } from "zod"
import { TRPCError } from "@trpc/server"
import { router, projectProcedure } from "../trpc.js"
import { assertAllInProject, type ScopedModel } from "../lib/projectScope.js"
import { withEntityLabels } from "../services/entityLabels.js"

// Mirrors CHANGELOG_MODELS in packages/db (null = the project itself).
const TRACKED = {
  Project: null,
  Act: "act",
  Scene: "scene",
  Shot: "shot",
  Person: "person",
  Location: "location",
  Prop: "prop",
  Styling: "styling",
  Equipment: "equipment",
  ProductionDay: "productionDay",
  Task: "task",
} as const satisfies Record<string, ScopedModel | null>
type TrackedEntity = keyof typeof TRACKED

export const changelogRouter = router({
  list: projectProcedure
    .input(
      z.object({
        projectId: z.string(),
        entityType: z.string().optional(),
        entityId: z.string().optional(),
        cursor: z.string().optional(),
        limit: z.number().int().min(1).max(100).default(30),
      })
    )
    .query(async ({ ctx, input }) => {
      const entries = await ctx.prisma.changeEntry.findMany({
        where: {
          projectId: input.projectId,
          ...(input.entityType ? { entityType: input.entityType } : {}),
          ...(input.entityId ? { entityId: input.entityId } : {}),
        },
        orderBy: { timestamp: "desc" },
        take: input.limit + 1,
        ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
        include: { user: { select: { id: true, name: true } } },
      })
      const nextCursor = entries.length > input.limit ? entries.pop()!.id : undefined
      return { entries: await withEntityLabels(ctx.prisma, input.projectId, entries), nextCursor }
    }),

  // Named versions (§4.2) — label the current state of an entity.
  nameVersion: projectProcedure
    .input(
      z.object({
        projectId: z.string(),
        entityType: z.string(),
        entityId: z.string(),
        namedVersion: z.string().min(1).max(200),
        note: z.string().max(1000).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Only entities the changelog tracks can be versioned, and the entity
      // must exist in THIS project (no labelling project B's rows from A).
      if (!Object.hasOwn(TRACKED, input.entityType)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "INVALID_ENTITY_TYPE" })
      }
      const scoped = TRACKED[input.entityType as TrackedEntity]
      if (scoped === null) {
        if (input.entityId !== input.projectId) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "ENTITY_NOT_IN_PROJECT:project" })
        }
      } else {
        await assertAllInProject(ctx.prisma, scoped, [input.entityId], input.projectId)
      }
      return ctx.prisma.changeEntry.create({
        data: {
          projectId: input.projectId,
          userId: ctx.dbUser.id,
          entityType: input.entityType,
          entityId: input.entityId,
          action: "UPDATED",
          namedVersion: input.namedVersion,
          note: input.note,
        },
      })
    }),
})
