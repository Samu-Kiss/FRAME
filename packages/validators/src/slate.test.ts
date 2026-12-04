import { describe, it, expect } from "vitest"
import { slateFieldSchema, slateConfigSchema, slateSaveSchema } from "./slate.js"

const field = (over: Record<string, unknown> = {}) => ({
  fieldKey: "scene",
  label: "Scene",
  valueSource: "auto",
  autoRef: "scene.number",
  ...over,
})

describe("slateFieldSchema", () => {
  it("accepts auto and manual fields", () => {
    expect(slateFieldSchema.safeParse(field()).success).toBe(true)
    expect(
      slateFieldSchema.safeParse(field({ fieldKey: "custom", valueSource: "manual", manualValue: "B-cam", enabled: false })).success
    ).toBe(true)
  })

  it("rejects unknown field keys and value sources", () => {
    expect(slateFieldSchema.safeParse(field({ fieldKey: "weather" })).success).toBe(false)
    expect(slateFieldSchema.safeParse(field({ valueSource: "computed" })).success).toBe(false)
  })

  it("enforces label / value lengths", () => {
    expect(slateFieldSchema.safeParse(field({ label: "" })).success).toBe(false)
    expect(slateFieldSchema.safeParse(field({ label: "x".repeat(41) })).success).toBe(false)
    expect(slateFieldSchema.safeParse(field({ manualValue: "x".repeat(121) })).success).toBe(false)
    expect(slateFieldSchema.safeParse(field({ autoRef: "x".repeat(101) })).success).toBe(false)
  })
})

describe("slateConfigSchema", () => {
  const valid = { enabled: true, layout: "standard", fields: [field(), field({ fieldKey: "take", label: "Take" })] }

  it("accepts a standard config", () => {
    expect(slateConfigSchema.safeParse(valid).success).toBe(true)
  })

  it("accepts an empty field list", () => {
    expect(slateConfigSchema.safeParse({ ...valid, fields: [] }).success).toBe(true)
  })

  it("caps the field list at 20", () => {
    const fields = (n: number) => Array.from({ length: n }, () => field())
    expect(slateConfigSchema.safeParse({ ...valid, fields: fields(20) }).success).toBe(true)
    expect(slateConfigSchema.safeParse({ ...valid, fields: fields(21) }).success).toBe(false)
  })

  it("rejects an unknown layout or a missing enabled flag", () => {
    expect(slateConfigSchema.safeParse({ ...valid, layout: "fancy" }).success).toBe(false)
    const { enabled: _e, ...noEnabled } = valid
    expect(slateConfigSchema.safeParse(noEnabled).success).toBe(false)
  })
})

describe("slateSaveSchema", () => {
  it("requires projectId, shotId and a valid config", () => {
    const config = { enabled: true, layout: "minimal", fields: [field()] }
    expect(slateSaveSchema.safeParse({ projectId: "p1", shotId: "s1", config }).success).toBe(true)
    expect(slateSaveSchema.safeParse({ projectId: "p1", config }).success).toBe(false)
    expect(
      slateSaveSchema.safeParse({ projectId: "p1", shotId: "s1", config: { ...config, fields: [field({ label: "" })] } }).success
    ).toBe(false)
  })
})
