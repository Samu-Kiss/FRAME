import { describe, it, expect } from "vitest"
import { exportRequestSchema } from "./export.js"
import { exportTypeSchema } from "./enums.js"

describe("exportRequestSchema", () => {
  it("defaults format to pdf", () => {
    const parsed = exportRequestSchema.parse({ projectId: "p1", type: "SHOT_LIST" })
    expect(parsed.format).toBe("pdf")
    expect(parsed.entityId).toBeUndefined()
  })

  it("keeps an explicit format", () => {
    expect(exportRequestSchema.parse({ projectId: "p1", type: "SHOT_LIST", format: "csv" }).format).toBe("csv")
    expect(exportRequestSchema.parse({ projectId: "p1", type: "SLATE_PNG", entityId: "s1", format: "png" }).format).toBe("png")
  })

  it("accepts every export type", () => {
    for (const type of exportTypeSchema.options) {
      expect(exportRequestSchema.safeParse({ projectId: "p1", type }).success).toBe(true)
    }
  })

  it("rejects unknown types and formats", () => {
    expect(exportRequestSchema.safeParse({ projectId: "p1", type: "INVOICE" }).success).toBe(false)
    expect(exportRequestSchema.safeParse({ projectId: "p1", type: "SHOT_LIST", format: "docx" }).success).toBe(false)
  })

  it("requires projectId", () => {
    expect(exportRequestSchema.safeParse({ type: "SHOT_LIST" }).success).toBe(false)
  })
})
