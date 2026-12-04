import { z } from "zod"
import { taskCreateSchema, taskUpdateSchema, taskStatusSchema } from "@frame/validators"
import { router, projectProcedure } from "../trpc.js"
import { assertInProject } from "./structure.js"
import { notify } from "../services/notify.js"
import type { PrismaClientType } from "@frame/db"
import { assertAllInProject, uniqueIds, type ScopedModel } from "../lib/projectScope.js"

// linkedEntityType values we can scope-check; unknown types are free-form labels.
const LINKABLE: Record<string, ScopedModel> = {
  act: "act", scene: "scene", shot: "shot", person: "person", location: "location",
  prop: "prop", styling: "styling", equipment: "equipment", productionday: "productionDay", task: "task",
}

// Every FK a task can carry must point inside the task's project.
async function assertTaskLinks(
  prisma: PrismaClientType,
  projectId: string,
  links: {
    personId?: string | null
    assigneeIds?: string[]
    propId?: string | null
    locationId?: string | null
    linkedEntityType?: string | null
    linkedEntityId?: string | null
  },
) {
  await assertAllInProject(prisma, "person", [links.personId, ...(links.assigneeIds ?? [])], projectId)
  await assertAllInProject(prisma, "prop", [links.propId], projectId)
  await assertAllInProject(prisma, "location", [links.locationId], projectId)
  const linked = links.linkedEntityType ? LINKABLE[links.linkedEntityType.toLowerCase()] : undefined
  if (linked) await assertAllInProject(prisma, linked, [links.linkedEntityId], projectId)
}

// Maps assigned production Persons to the User accounts that should be
// notified (a Person without a login simply produces no notification).
// Fire-and-forget: it must never reject (an unhandled rejection would
// crash the process) nor fail the mutation that triggered it.
async function notifyAssignees(
  prisma: PrismaClientType,
  params: { projectId: string; personIds: string[]; taskId: string; taskTitle: string; actorId: string; actorName: string }
) {
  try {
    if (!params.personIds.length) return
    const persons = await prisma.person.findMany({
      where: { id: { in: params.personIds }, projectId: params.projectId, userId: { not: null } },
      select: { userId: true },
    })
    await notify(prisma, {
      projectId: params.projectId,
      recipientIds: persons.map((p) => p.userId!).filter(Boolean),
      actorId: params.actorId,
      actorName: params.actorName,
      type: "TASK_ASSIGNED",
      entityType: "Task",
      entityId: params.taskId,
      message: `${params.actorName} assigned you a task: ${params.taskTitle}`,
    })
  } catch (err) {
    console.error("[tasks] notifyAssignees failed:", err)
  }
}

// `as const` keeps the literal `true`s — otherwise Prisma's payload
// inference degrades and the client-side types turn into `any`.
const taskInclude = {
  person: { select: { id: true, name: true, department: true } },
  assignees: { include: { person: { select: { id: true, name: true } } } },
  createdBy: { select: { id: true, name: true } },
  prop: { select: { id: true, name: true } },
  location: { select: { id: true, name: true } },
} as const

// Tasks are the operational inbox of every project member (§4.6) —
// membership is enough to create/manage them, no granular permission.
export const tasksRouter = router({
  list: projectProcedure
    .input(
      z.object({
        projectId: z.string(),
        personId: z.string().optional(),
        status: taskStatusSchema.optional(),
      })
    )
    .query(async ({ ctx, input }) => {
      return ctx.prisma.task.findMany({
        where: {
          projectId: input.projectId,
          // a person's board shows what they own AND what they're assigned to
          ...(input.personId
            ? { OR: [{ personId: input.personId }, { assignees: { some: { personId: input.personId } } }] }
            : {}),
          ...(input.status ? { status: input.status } : {}),
        },
        orderBy: [{ priority: "desc" }, { dueDate: "asc" }, { createdAt: "desc" }],
        include: taskInclude,
      })
    }),

  create: projectProcedure.input(taskCreateSchema).mutation(async ({ ctx, input }) => {
    // the owner already sees the task on their board — don't double-list them
    const assigneeIds = uniqueIds(input.assigneeIds).filter((id) => id !== input.personId)
    await assertTaskLinks(ctx.prisma, input.projectId, { ...input, assigneeIds })
    const task = await ctx.prisma.task.create({
      data: {
        projectId: input.projectId,
        personId: input.personId,
        title: input.title,
        description: input.description as never,
        status: input.status,
        priority: input.priority,
        dueDate: input.dueDate ? new Date(input.dueDate) : null,
        linkedEntityType: input.linkedEntityType,
        linkedEntityId: input.linkedEntityId,
        propId: input.propId,
        locationId: input.locationId,
        createdById: ctx.dbUser.id,
        assignees: assigneeIds.length
          ? { create: assigneeIds.map((personId) => ({ personId })) }
          : undefined,
      },
      include: taskInclude,
    })
    void notifyAssignees(ctx.prisma, {
      projectId: input.projectId,
      personIds: assigneeIds,
      taskId: task.id,
      taskTitle: task.title,
      actorId: ctx.dbUser.id,
      actorName: ctx.dbUser.name,
    })
    return task
  }),

  update: projectProcedure.input(taskUpdateSchema).mutation(async ({ ctx, input }) => {
    await assertInProject(ctx.prisma.task, input.taskId, input.projectId, "task")
    const { dueDate, description, ...rest } = input.data
    const requestedAssignees = input.assigneeIds ? uniqueIds(input.assigneeIds) : undefined
    await assertTaskLinks(ctx.prisma, input.projectId, { ...input.data, assigneeIds: requestedAssignees })

    // Task update + assignee-set replacement commit (or roll back) together.
    const { task, newAssigneeIds } = await ctx.prisma.$transaction(async (tx) => {
      const updated = await tx.task.update({
        where: { id: input.taskId },
        data: {
          ...rest,
          description: description as never,
          ...(dueDate !== undefined ? { dueDate: dueDate ? new Date(dueDate) : null } : {}),
        },
        include: taskInclude,
      })
      if (!requestedAssignees) return { task: updated, newAssigneeIds: [] as string[] }

      const assigneeIds = requestedAssignees.filter((id) => id !== updated.personId)
      const existing = await tx.taskAssignee.findMany({
        where: { taskId: input.taskId },
        select: { personId: true },
      })
      const existingIds = new Set(existing.map((a) => a.personId))
      await tx.taskAssignee.deleteMany({ where: { taskId: input.taskId } })
      if (assigneeIds.length) {
        await tx.taskAssignee.createMany({
          data: assigneeIds.map((personId) => ({ taskId: input.taskId, personId })),
        })
      }
      return { task: updated, newAssigneeIds: assigneeIds.filter((id) => !existingIds.has(id)) }
    })

    // notify only the newly added assignees
    if (newAssigneeIds.length) {
      void notifyAssignees(ctx.prisma, {
        projectId: input.projectId,
        personIds: newAssigneeIds,
        taskId: task.id,
        taskTitle: task.title,
        actorId: ctx.dbUser.id,
        actorName: ctx.dbUser.name,
      })
    }
    return task
  }),

  delete: projectProcedure
    .input(z.object({ projectId: z.string(), taskId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await assertInProject(ctx.prisma.task, input.taskId, input.projectId, "task")
      await ctx.prisma.task.delete({ where: { id: input.taskId } })
      return { ok: true }
    }),
})
