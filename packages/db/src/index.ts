import { PrismaClient, Prisma } from "@prisma/client"
import { computeDiff } from "./diff.js"
import { getCurrentUserId, isChangelogSuppressed } from "./context.js"

export * from "@prisma/client"
export { Prisma }
export { computeDiff } from "./diff.js"
export type { DiffOp } from "./diff.js"
export { requestContext, getCurrentUserId, withoutChangelog } from "./context.js"
export type { RequestContext } from "./context.js"

// Models tracked by the global changelog (§4.2). Each resolves its
// projectId from a denormalized column (ScheduleBlock via its
// ProductionDay); Project resolves to itself.
//
// The ChangeEntry stream doubles as the realtime signal for the web app:
// Realtime cannot filter DELETE events by project, but ChangeEntry INSERTs
// carry projectId — so every model the UI must live-sync is logged here.
export const CHANGELOG_MODELS = new Set([
  "Project",
  "Act",
  "Scene",
  "Shot",
  "Person",
  "Location",
  "Prop",
  "Styling",
  "Equipment",
  "ProductionDay",
  "Task",
  "Comment",
  "BudgetItem",
  "ScheduleBlock",
])

/**
 * Child / junction rows don't get their own changelog entries. A write to
 * one logs a single "parent UPDATED" entry instead (diff null, note names
 * the child model) — enough for live sync to refetch the parent's queries
 * and for the history to show "Shot 1A-03 updated", without needing every
 * router to bump the parent's updatedAt. Bulk ops (createMany/deleteMany)
 * are covered too, since routers replace call sheets etc. wholesale.
 */
export const CHILD_MODELS: Record<string, { fk: string; parent: ParentModel }> = {
  CrewCall: { fk: "productionDayId", parent: "ProductionDay" },
  TalentCall: { fk: "productionDayId", parent: "ProductionDay" },
  ProductionDayLocation: { fk: "productionDayId", parent: "ProductionDay" },
  ScheduleBlockShot: { fk: "scheduleBlockId", parent: "ScheduleBlock" },
  ShotPerson: { fk: "shotId", parent: "Shot" },
  ShotProp: { fk: "shotId", parent: "Shot" },
  ShotEquipment: { fk: "shotId", parent: "Shot" },
  ShotStyling: { fk: "shotId", parent: "Shot" },
  SceneProp: { fk: "sceneId", parent: "Scene" },
  PersonEquipment: { fk: "equipmentId", parent: "Equipment" },
  Garment: { fk: "stylingId", parent: "Styling" },
  Accessory: { fk: "stylingId", parent: "Styling" },
  MoodboardItem: { fk: "boardId", parent: "MoodboardBoard" },
}

type ParentModel = "ProductionDay" | "ScheduleBlock" | "Shot" | "Scene" | "Equipment" | "Styling" | "MoodboardBoard"

const WRITE_OPERATIONS = new Set(["create", "update", "delete", "upsert"])
const CHILD_WRITE_OPERATIONS = new Set([
  "create", "update", "delete", "upsert", "createMany", "createManyAndReturn", "updateMany", "updateManyAndReturn", "deleteMany",
])

type AnyRecord = Record<string, unknown>

const base = new PrismaClient()

/** projectId of a parent row (ScheduleBlock / MoodboardBoard go one hop further). */
async function projectIdOf(parent: ParentModel, id: string): Promise<string | null> {
  switch (parent) {
    case "ScheduleBlock": {
      const b = await base.scheduleBlock.findUnique({ where: { id }, select: { productionDay: { select: { projectId: true } } } })
      return b?.productionDay.projectId ?? null
    }
    case "MoodboardBoard": {
      const b = await base.moodboardBoard.findUnique({ where: { id }, select: { projectId: true, scene: { select: { projectId: true } } } })
      return b?.projectId ?? b?.scene?.projectId ?? null
    }
    case "ProductionDay":
      return (await base.productionDay.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null
    case "Shot":
      return (await base.shot.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null
    case "Scene":
      return (await base.scene.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null
    case "Equipment":
      return (await base.equipment.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null
    case "Styling":
      return (await base.styling.findUnique({ where: { id }, select: { projectId: true } }))?.projectId ?? null
  }
}

/** Foreign-key violations (parent/project already gone) are expected races — not worth logging. */
function isExpectedWriteFailure(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  return code === "P2003" || code === "P2025"
}

function report(err: unknown, what: string) {
  if (isExpectedWriteFailure(err)) return
  console.error(`[changelog] failed to log ${what}:`, err)
}

async function logChange(params: {
  model: string
  operation: string
  before: AnyRecord | null
  result: AnyRecord | null
}) {
  const { model, operation, before, result } = params
  const record = result ?? before
  if (!record) return

  const action =
    operation === "create" || (operation === "upsert" && !before)
      ? "CREATED"
      : operation === "delete"
        ? "DELETED"
        : "UPDATED"

  // Project deletes cascade to ChangeEntry — an entry for it would always
  // fail its FK. Nothing to log.
  if (model === "Project" && action === "DELETED") return

  const projectId =
    model === "Project"
      ? (record.id as string)
      : model === "ScheduleBlock"
        ? await projectIdOf("ProductionDay", record.productionDayId as string)
        : (record.projectId as string | undefined)
  if (!projectId) return

  const diff = action === "UPDATED" ? computeDiff(before, result) : null
  if (action === "UPDATED" && diff && diff.length === 0) return

  await base.changeEntry.create({
    data: {
      projectId,
      userId: getCurrentUserId() ?? null,
      entityType: model,
      entityId: record.id as string,
      action,
      diff: diff ? (diff as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
    },
  })
}

/** Parent ids touched by a child-model write, from the result row(s) or the args. */
export function childParentIds(fk: string, args: unknown, result: unknown): string[] {
  const ids = new Set<string>()
  const take = (v: unknown) => {
    if (typeof v === "string") ids.add(v)
    else if (v && typeof v === "object" && Array.isArray((v as { in?: unknown }).in)) {
      for (const x of (v as { in: unknown[] }).in) if (typeof x === "string") ids.add(x)
    }
  }
  const fromRows = (rows: unknown) => {
    for (const r of Array.isArray(rows) ? rows : [rows]) if (r && typeof r === "object") take((r as AnyRecord)[fk])
  }
  fromRows(result)
  const a = (args ?? {}) as { where?: AnyRecord; data?: unknown; create?: AnyRecord }
  if (a.where) {
    take(a.where[fk])
    // compound unique keys, e.g. { shotId_propId: { shotId, propId } }
    for (const v of Object.values(a.where)) if (v && typeof v === "object" && !Array.isArray(v)) take((v as AnyRecord)[fk])
  }
  fromRows(a.data)
  if (a.create) take(a.create[fk])
  return [...ids]
}

async function logChildChange(model: string, operation: string, args: unknown, result: unknown) {
  const spec = CHILD_MODELS[model]
  if (!spec) return
  const userId = getCurrentUserId() ?? null
  for (const parentId of childParentIds(spec.fk, args, result)) {
    const projectId = await projectIdOf(spec.parent, parentId)
    if (!projectId) continue
    await base.changeEntry.create({
      data: {
        projectId,
        userId,
        entityType: spec.parent,
        entityId: parentId,
        action: "UPDATED",
        diff: Prisma.JsonNull,
        note: `${model} ${operation}`,
      },
    })
  }
}

export const prisma = base.$extends({
  name: "changelog",
  query: {
    $allModels: {
      async $allOperations({ model, operation, args, query }) {
        if (isChangelogSuppressed()) return query(args)

        if (CHILD_MODELS[model] && CHILD_WRITE_OPERATIONS.has(operation)) {
          const result = await query(args)
          // Fire-and-forget — the changelog must never block or fail a mutation
          void logChildChange(model, operation, args, result).catch((err) => report(err, `${operation} on ${model}`))
          return result
        }

        if (!WRITE_OPERATIONS.has(operation) || !CHANGELOG_MODELS.has(model)) {
          return query(args)
        }

        // Snapshot before the mutation so we can diff (update/delete/upsert)
        let before: AnyRecord | null = null
        const where = (args as { where?: AnyRecord }).where
        if (operation !== "create" && where) {
          try {
            before = (await (base as never as Record<string, { findFirst: (a: unknown) => Promise<AnyRecord | null> }>)[
              model.charAt(0).toLowerCase() + model.slice(1)
            ]!.findFirst({ where })) as AnyRecord | null
          } catch {
            before = null
          }
        }

        const result = (await query(args)) as AnyRecord | null

        void logChange({ model, operation, before, result }).catch((err) => report(err, `${operation} on ${model}`))

        return result
      },
    },
  },
})

export type PrismaClientType = typeof prisma
