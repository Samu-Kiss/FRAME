import { describe, it, expect } from "vitest"
import { CHANGELOG_MODELS, CHILD_MODELS, childParentIds } from "./index.js"

describe("changelog coverage", () => {
  it("tracks the models the web live-sync relies on (no unfiltered DELETE listeners)", () => {
    for (const m of ["Comment", "BudgetItem", "ScheduleBlock"]) expect(CHANGELOG_MODELS.has(m)).toBe(true)
  })

  it("maps child/junction rows to their parent", () => {
    expect(CHILD_MODELS.CrewCall).toEqual({ fk: "productionDayId", parent: "ProductionDay" })
    expect(CHILD_MODELS.ShotProp).toEqual({ fk: "shotId", parent: "Shot" })
    expect(CHILD_MODELS.MoodboardItem).toEqual({ fk: "boardId", parent: "MoodboardBoard" })
  })
})

describe("childParentIds", () => {
  it("reads the parent id from a single-row result", () => {
    expect(childParentIds("shotId", { where: { shotId_propId: { shotId: "s1", propId: "p1" } } }, { shotId: "s1", propId: "p1" })).toEqual(["s1"])
  })

  it("reads bulk ops from where / data (deleteMany + createMany replace patterns)", () => {
    expect(childParentIds("productionDayId", { where: { productionDayId: "d1" } }, { count: 3 })).toEqual(["d1"])
    expect(
      childParentIds("productionDayId", { data: [{ productionDayId: "d1" }, { productionDayId: "d2" }, { productionDayId: "d1" }] }, { count: 3 }),
    ).toEqual(["d1", "d2"])
    expect(childParentIds("shotId", { where: { shotId: { in: ["a", "b"] } } }, { count: 2 })).toEqual(["a", "b"])
  })

  it("returns nothing when the parent can't be determined", () => {
    expect(childParentIds("shotId", { where: { id: { in: ["x"] } } }, { count: 1 })).toEqual([])
  })
})
