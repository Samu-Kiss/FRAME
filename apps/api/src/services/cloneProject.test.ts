import { describe, it, expect, vi } from "vitest"

vi.mock("@frame/db", () => ({
  prisma: {},
  withoutChangelog: <T>(fn: () => Promise<T>) => fn(),
  Prisma: { DbNull: "DbNull", TransactionIsolationLevel: { RepeatableRead: "RepeatableRead" } },
}))

import { cloneProject, remapScriptRef } from "./cloneProject.js"

type Call = { data: unknown }

/** A fake Prisma client: every model delegate records its writes; reads come from `reads`. */
function makeDb(reads: Record<string, unknown>) {
  const calls: Record<string, Call[]> = {}
  const delegate = (model: string) => ({
    create: vi.fn(async (args: Call) => {
      ;(calls[`${model}.create`] ??= []).push(args)
      return { id: model === "project" ? "NEW_PROJECT" : "x", ...(args.data as object) }
    }),
    createMany: vi.fn(async (args: Call) => {
      ;(calls[`${model}.createMany`] ??= []).push(args)
      return { count: (args.data as unknown[]).length }
    }),
    findMany: vi.fn(async () => (reads[`${model}.findMany`] ?? []) as unknown[]),
    findUniqueOrThrow: vi.fn(async () => reads[`${model}.findUniqueOrThrow`]),
  })
  const models = new Map<string, ReturnType<typeof delegate>>()
  const tx = new Proxy({} as Record<string, unknown>, {
    get: (_t, key: string) => {
      if (!models.has(key)) models.set(key, delegate(key))
      return models.get(key)
    },
  })
  const db = {
    $transaction: vi.fn(async (fn: (t: unknown) => unknown, opts: unknown) => {
      ;(calls.$transactionOpts ??= []).push({ data: opts })
      return fn(tx)
    }),
    changeEntry: { create: vi.fn(async () => ({})) },
  }
  return { db, calls, tx }
}

const SOURCE = {
  id: "src", type: "COMMERCIAL", client: null, brand: null, description: null, shootDates: null,
  acts: [{ id: "act1", number: 1, title: "A", description: null, order: 0 }],
  persons: [
    { id: "per1", name: "Ana", email: null, phone: null, department: "TALENT", role: "Lead", type: "TALENT", callTime: null, notes: null, userId: "auth-user-1", talent: null, crew: null, postCrew: null, client: null },
  ],
  locations: [{ id: "loc1", name: "Roof", type: "EXTERIOR" }],
  props: [{ id: "prop1", name: "Phone", category: "OTHER", quantity: 1, status: "SEARCHING" }],
  stylings: [],
  equipment: [],
  productionDays: [],
  script: { id: "scr1", content: { type: "doc" } },
  moodboard: null,
  tasks: [
    {
      id: "task1", personId: "per1", title: "Buy phone", description: null, status: "PENDING", priority: "HIGH",
      dueDate: new Date("2026-12-10T00:00:00Z"), linkedEntityType: "Prop", linkedEntityId: "prop1",
      propId: "prop1", locationId: "loc1", createdById: "someone-else", assignees: [{ taskId: "task1", personId: "per1" }],
    },
  ],
  budgetItems: [
    { id: "b1", category: "CATERING", label: "Meals", estimated: 45, actual: 52, quantity: 30, unit: "person/day", notes: null, order: 0 },
  ],
}

const SCENES = [
  { id: "sc1", actId: "act1", number: "1A", title: "Roof", synopsis: null, daylight: "NIGHT", estimatedDuration: null, status: "NOT_FILMED", notes: null, order: 0, locationId: "loc1", scriptId: "scr1", scriptRef: { scriptId: "scr1", blockId: "blk9" } },
]
const SCENE_BOARDS = [
  { id: "mb1", sceneId: "sc1", projectId: null, title: "Look", layout: "grid", items: [{ id: "mi1", type: "COLOR_SWATCH", color: "#fff", content: null, caption: null, posX: 1, posY: 2, width: 3, height: 4, order: 0, assetId: "asset1" }] },
]

async function runClone() {
  const { db, calls } = makeDb({
    "project.findUniqueOrThrow": SOURCE,
    "scene.findMany": SCENES,
    "moodboardBoard.findMany": SCENE_BOARDS,
  })
  const res = await cloneProject(
    { sourceProjectId: "src", ownerId: "owner", ownerName: "O", newTitle: "Copy", creationSource: "cloned_project" },
    db as never,
  )
  const one = <T>(key: string) => calls[key]![0]!.data as T
  return { res, calls, one, db }
}

describe("cloneProject", () => {
  it("reads the source inside a repeatable-read transaction", async () => {
    const { calls, db } = await runClone()
    expect(db.$transaction).toHaveBeenCalledTimes(1)
    expect(calls.$transactionOpts![0]!.data).toMatchObject({ isolationLevel: "RepeatableRead" })
  })

  it("marks the new project with the caller's creationSource", async () => {
    const { res, one } = await runClone()
    expect(res).toEqual({ id: "NEW_PROJECT" })
    expect(one<{ creationSource: string; clonedFromId: string }>("project.create")).toMatchObject({
      creationSource: "cloned_project",
      clonedFromId: "src",
    })
  })

  it("does not copy Person.userId logins", async () => {
    const { one } = await runClone()
    const [person] = one<Record<string, unknown>[]>("person.createMany")
    expect(person).not.toHaveProperty("userId")
  })

  it("copies tasks (remapped person/prop/location/link, creator = new owner) and assignees", async () => {
    const { one } = await runClone()
    const [person] = one<{ id: string }[]>("person.createMany")
    const [prop] = one<{ id: string }[]>("prop.createMany")
    const [loc] = one<{ id: string }[]>("location.createMany")
    const [task] = one<Record<string, unknown>[]>("task.createMany")
    expect(task).toMatchObject({
      projectId: "NEW_PROJECT", title: "Buy phone", priority: "HIGH",
      personId: person!.id, propId: prop!.id, locationId: loc!.id,
      linkedEntityType: "Prop", linkedEntityId: prop!.id, createdById: "owner",
    })
    expect(task!.id).not.toBe("task1")
    expect(one<unknown[]>("taskAssignee.createMany")).toEqual([{ taskId: task!.id, personId: person!.id }])
  })

  it("copies budget items", async () => {
    const { one } = await runClone()
    expect(one<unknown[]>("budgetItem.createMany")).toEqual([
      { projectId: "NEW_PROJECT", category: "CATERING", label: "Meals", estimated: 45, actual: 52, quantity: 30, unit: "person/day", notes: null, order: 0 },
    ])
  })

  it("links scenes to the cloned script and copies scene moodboards (without assets)", async () => {
    const { one } = await runClone()
    const script = one<{ id: string }>("script.create")
    const [scene] = one<{ id: string; scriptId: string; scriptRef: unknown }[]>("scene.createMany")
    expect(scene!.scriptId).toBe(script.id)
    expect(scene!.scriptRef).toEqual({ scriptId: script.id, blockId: "blk9" })

    const [board] = one<{ id: string; sceneId: string }[]>("moodboardBoard.createMany")
    expect(board!.sceneId).toBe(scene!.id)
    const [item] = one<Record<string, unknown>[]>("moodboardItem.createMany")
    expect(item).toMatchObject({ boardId: board!.id, color: "#fff", posX: 1 })
    expect(item).not.toHaveProperty("assetId")
  })
})

describe("remapScriptRef", () => {
  it("points the ref at the new script, or drops it when there is none", () => {
    expect(remapScriptRef({ scriptId: "old", blockId: "b" }, "new")).toEqual({ scriptId: "new", blockId: "b" })
    expect(remapScriptRef({ scriptId: "old", blockId: "b" }, null)).toBeNull()
    expect(remapScriptRef(null, "new")).toBeNull()
  })
})
