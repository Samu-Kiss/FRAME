import { TRPCError } from "@trpc/server"

// Cross-project foreign-id guard. Every input that LINKS entities (a scene's
// locationId, a shot's person set, a task's assignees, …) must reference
// rows of the same project — otherwise a member of project A could attach
// (and then read back through includes) rows of project B by guessing ids.

// How each model resolves to its project. Most rows carry a denormalized
// projectId; the rest are scoped through their parent.
const SCOPE: Record<ScopedModel, { delegate: string; key: string; where: (projectId: string) => Record<string, unknown> }> = {
  act: { delegate: "act", key: "id", where: (projectId) => ({ projectId }) },
  scene: { delegate: "scene", key: "id", where: (projectId) => ({ projectId }) },
  shot: { delegate: "shot", key: "id", where: (projectId) => ({ projectId }) },
  person: { delegate: "person", key: "id", where: (projectId) => ({ projectId }) },
  location: { delegate: "location", key: "id", where: (projectId) => ({ projectId }) },
  prop: { delegate: "prop", key: "id", where: (projectId) => ({ projectId }) },
  styling: { delegate: "styling", key: "id", where: (projectId) => ({ projectId }) },
  equipment: { delegate: "equipment", key: "id", where: (projectId) => ({ projectId }) },
  productionDay: { delegate: "productionDay", key: "id", where: (projectId) => ({ projectId }) },
  task: { delegate: "task", key: "id", where: (projectId) => ({ projectId }) },
  asset: { delegate: "asset", key: "id", where: (projectId) => ({ projectId }) },
  // No projectId column — scoped through the parent
  scheduleBlock: { delegate: "scheduleBlock", key: "id", where: (projectId) => ({ productionDay: { projectId } }) },
  // Crew is keyed by its Person id (PersonEquipment.crewId → Crew.personId)
  crew: { delegate: "crew", key: "personId", where: (projectId) => ({ person: { projectId } }) },
}

export type ScopedModel =
  | "act" | "scene" | "shot" | "person" | "location" | "prop" | "styling"
  | "equipment" | "productionDay" | "task" | "asset" | "scheduleBlock" | "crew"

type CountDelegate = { count: (args: { where: Record<string, unknown> }) => Promise<number> }

/** Deduplicates ids, dropping null/undefined/empty values. */
export function uniqueIds(ids: ReadonlyArray<string | null | undefined> | null | undefined): string[] {
  return [...new Set((ids ?? []).filter((id): id is string => typeof id === "string" && id.length > 0))]
}

/**
 * Asserts every id belongs to `projectId`. Accepts null/undefined entries
 * (an unset optional FK) and duplicates. Throws BAD_REQUEST
 * `ENTITY_NOT_IN_PROJECT:<model>` if any id is unknown or foreign.
 * `db` is the Prisma client or an interactive-transaction client.
 */
export async function assertAllInProject(
  db: unknown,
  model: ScopedModel,
  ids: ReadonlyArray<string | null | undefined> | string | null | undefined,
  projectId: string,
): Promise<void> {
  const list = uniqueIds(typeof ids === "string" ? [ids] : ids)
  if (list.length === 0) return
  const scope = SCOPE[model]
  const delegate = (db as Record<string, CountDelegate | undefined>)[scope.delegate]
  if (!delegate) throw new Error(`assertAllInProject: unknown delegate ${scope.delegate}`)
  const count = await delegate.count({
    where: { [scope.key]: { in: list }, ...scope.where(projectId) },
  })
  if (count !== list.length) {
    throw new TRPCError({ code: "BAD_REQUEST", message: `ENTITY_NOT_IN_PROJECT:${model}` })
  }
}
