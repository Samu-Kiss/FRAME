import { describe, it, expect, vi } from "vitest"
import { assertAllInProject, uniqueIds } from "./projectScope.js"

// Fake delegate: only ids in `inProject` count as belonging to the project.
function db(inProject: string[]) {
  const count = vi.fn(async ({ where }: { where: Record<string, { in?: string[] } | unknown> }) => {
    const key = "personId" in where ? "personId" : "id"
    const ids = (where[key] as { in: string[] }).in
    return ids.filter((id) => inProject.includes(id)).length
  })
  return { count, client: { location: { count }, person: { count }, scheduleBlock: { count }, crew: { count }, asset: { count } } }
}

describe("assertAllInProject", () => {
  it("passes when every id belongs to the project (duplicates and nulls ignored)", async () => {
    const { client, count } = db(["l1", "l2"])
    await expect(assertAllInProject(client, "location", ["l1", "l2", "l1", null, undefined], "p1")).resolves.toBeUndefined()
    expect(count).toHaveBeenCalledWith({ where: { id: { in: ["l1", "l2"] }, projectId: "p1" } })
  })

  it("rejects a foreign id with BAD_REQUEST ENTITY_NOT_IN_PROJECT:<model>", async () => {
    const { client } = db(["l1"])
    await expect(assertAllInProject(client, "location", ["l1", "foreign"], "p1")).rejects.toMatchObject({
      code: "BAD_REQUEST",
      message: "ENTITY_NOT_IN_PROJECT:location",
    })
  })

  it("rejects a single foreign id passed as a string", async () => {
    const { client } = db([])
    await expect(assertAllInProject(client, "asset", "a_other", "p1")).rejects.toMatchObject({
      message: "ENTITY_NOT_IN_PROJECT:asset",
    })
  })

  it("is a no-op (no query) for empty / null input", async () => {
    const { client, count } = db([])
    await assertAllInProject(client, "person", [], "p1")
    await assertAllInProject(client, "person", [null], "p1")
    await assertAllInProject(client, "person", undefined, "p1")
    expect(count).not.toHaveBeenCalled()
  })

  it("scopes parent-less models through their parent", async () => {
    const { client, count } = db(["b1", "c1"])
    await assertAllInProject(client, "scheduleBlock", ["b1"], "p1")
    expect(count).toHaveBeenLastCalledWith({ where: { id: { in: ["b1"] }, productionDay: { projectId: "p1" } } })
    await assertAllInProject(client, "crew", ["c1"], "p1")
    expect(count).toHaveBeenLastCalledWith({ where: { personId: { in: ["c1"] }, person: { projectId: "p1" } } })
  })
})

describe("uniqueIds", () => {
  it("dedupes and drops empty values", () => {
    expect(uniqueIds(["a", "b", "a", "", null, undefined])).toEqual(["a", "b"])
    expect(uniqueIds(undefined)).toEqual([])
  })
})
