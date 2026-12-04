import { describe, it, expect } from "vitest"
import { budgetCategorySchema, budgetItemCreateSchema, budgetItemUpdateSchema } from "./budget.js"

describe("budgetItemCreateSchema", () => {
  const valid = { projectId: "p1", category: "CREW" as const, label: "Gaffer", estimated: 850 }

  it("accepts a minimal line item", () => {
    expect(budgetItemCreateSchema.parse(valid)).toEqual(valid)
  })

  it("accepts actuals, quantity, unit and notes", () => {
    const full = { ...valid, actual: 900, quantity: 3, unit: "day", notes: "Overtime on day 2" }
    expect(budgetItemCreateSchema.parse(full)).toEqual(full)
  })

  it("accepts zero amounts and a null actual", () => {
    expect(budgetItemCreateSchema.safeParse({ ...valid, estimated: 0, actual: null }).success).toBe(true)
  })

  it("rejects negative money / quantity", () => {
    expect(budgetItemCreateSchema.safeParse({ ...valid, estimated: -1 }).success).toBe(false)
    expect(budgetItemCreateSchema.safeParse({ ...valid, actual: -0.01 }).success).toBe(false)
    expect(budgetItemCreateSchema.safeParse({ ...valid, quantity: -2 }).success).toBe(false)
  })

  it("rejects numeric strings (no coercion)", () => {
    expect(budgetItemCreateSchema.safeParse({ ...valid, estimated: "850" }).success).toBe(false)
  })

  it("rejects an unknown category", () => {
    expect(budgetItemCreateSchema.safeParse({ ...valid, category: "MARKETING" }).success).toBe(false)
  })

  it("enforces label and text lengths", () => {
    expect(budgetItemCreateSchema.safeParse({ ...valid, label: "" }).success).toBe(false)
    expect(budgetItemCreateSchema.safeParse({ ...valid, unit: "x".repeat(41) }).success).toBe(false)
    expect(budgetItemCreateSchema.safeParse({ ...valid, notes: "x".repeat(501) }).success).toBe(false)
  })

  it("requires projectId (merged from the base object)", () => {
    const { projectId: _p, ...rest } = valid
    expect(budgetItemCreateSchema.safeParse(rest).success).toBe(false)
  })
})

describe("budgetItemUpdateSchema", () => {
  it("accepts a partial patch", () => {
    const parsed = budgetItemUpdateSchema.parse({ projectId: "p1", itemId: "i1", data: { actual: 120 } })
    expect(parsed.data).toEqual({ actual: 120 })
  })

  it("still validates patched fields", () => {
    expect(budgetItemUpdateSchema.safeParse({ projectId: "p1", itemId: "i1", data: { estimated: -5 } }).success).toBe(false)
  })
})

describe("budgetCategorySchema", () => {
  it("covers the 12 production categories", () => {
    expect(budgetCategorySchema.options).toHaveLength(12)
    expect(budgetCategorySchema.options).toContain("CONTINGENCY")
  })
})
