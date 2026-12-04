import { describe, it, expect, vi } from "vitest"
import { FULL_PERMISSIONS } from "@frame/validators"
import { structureRouter } from "./structure.js"
import { makeSceneNumberer } from "./breakdown.js"

function makePrisma(propsInProject: string[]) {
  const prisma = {
    user: { upsert: vi.fn(async () => ({ id: "u1", email: "a@b.c", name: "A", plan: "PRO" })) },
    projectMember: {
      findUnique: vi.fn(async () => ({
        isAdmin: true, permissions: FULL_PERMISSIONS, project: { ownerId: "u1", owner: { plan: "PRO" } },
      })),
    },
    shot: { findUnique: vi.fn(async () => ({ id: "s1", projectId: "p1" })) },
    prop: {
      count: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) =>
        where.id.in.filter((id) => propsInProject.includes(id)).length),
    },
    shotProp: {
      deleteMany: vi.fn(() => ({ op: "deleteMany" })),
      createMany: vi.fn(() => ({ op: "createMany" })),
    },
    $transaction: vi.fn(async (ops: unknown) => ops),
  }
  return prisma
}

const callerFor = (prisma: ReturnType<typeof makePrisma>) =>
  structureRouter.createCaller({ user: { id: "u1", email: "a@b.c", name: "A" }, prisma: prisma as never, ip: "127.0.0.1" } as never)

describe("structure.setShotProps — project scoping", () => {
  it("rejects a prop id from another project before touching the set", async () => {
    const prisma = makePrisma(["pr1"])
    await expect(
      callerFor(prisma).setShotProps({ projectId: "p1", shotId: "s1", ids: ["pr1", "foreign"] }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: "ENTITY_NOT_IN_PROJECT:prop" })
    expect(prisma.shotProp.deleteMany).not.toHaveBeenCalled()
    expect(prisma.$transaction).not.toHaveBeenCalled()
  })

  it("replaces the set atomically with deduped ids", async () => {
    const prisma = makePrisma(["pr1", "pr2"])
    await callerFor(prisma).setShotProps({ projectId: "p1", shotId: "s1", ids: ["pr1", "pr2", "pr1"] })
    expect(prisma.$transaction).toHaveBeenCalledTimes(1)
    expect(prisma.shotProp.createMany).toHaveBeenCalledWith({
      data: [{ shotId: "s1", propId: "pr1" }, { shotId: "s1", propId: "pr2" }],
    })
  })
})

describe("makeSceneNumberer", () => {
  it("continues after the max numeric number in the act and skips taken values", () => {
    const next = makeSceneNumberer(["1", "2", "2A", "5"])
    expect([next(), next()]).toEqual(["6", "7"])
  })
  it("starts at 1 for an empty act", () => {
    expect(makeSceneNumberer([])()).toBe("1")
  })
})
