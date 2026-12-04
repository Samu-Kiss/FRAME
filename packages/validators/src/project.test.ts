import { describe, it, expect } from "vitest"
import {
  permissionSetSchema,
  FULL_PERMISSIONS,
  READ_ONLY_PERMISSIONS,
  projectCreateSchema,
  projectCreateFromTemplateSchema,
  projectUpdateSchema,
  memberAddSchema,
  memberUpdateSchema,
} from "./project.js"

describe("permissionSetSchema", () => {
  it("accepts the built-in permission presets", () => {
    expect(permissionSetSchema.parse(FULL_PERMISSIONS)).toEqual(FULL_PERMISSIONS)
    expect(permissionSetSchema.parse(READ_ONLY_PERMISSIONS)).toEqual(READ_ONLY_PERMISSIONS)
  })

  it("presets are opposites on every key", () => {
    for (const key of Object.keys(FULL_PERMISSIONS) as Array<keyof typeof FULL_PERMISSIONS>) {
      expect(FULL_PERMISSIONS[key]).toBe(true)
      expect(READ_ONLY_PERMISSIONS[key]).toBe(false)
    }
  })

  it("rejects a set with a missing key", () => {
    const { canExport: _omit, ...partial } = FULL_PERMISSIONS
    expect(permissionSetSchema.safeParse(partial).success).toBe(false)
  })

  it("rejects non-boolean values", () => {
    expect(permissionSetSchema.safeParse({ ...FULL_PERMISSIONS, isAdmin: "yes" }).success).toBe(false)
  })

  it("strips unknown keys", () => {
    const parsed = permissionSetSchema.parse({ ...READ_ONLY_PERMISSIONS, canFly: true })
    expect(parsed).not.toHaveProperty("canFly")
  })
})

describe("projectCreateSchema", () => {
  const valid = { title: "Afterglow", type: "COMMERCIAL" as const }

  it("accepts a minimal project", () => {
    expect(projectCreateSchema.parse(valid)).toEqual(valid)
  })

  it("accepts all optional fields", () => {
    const full = {
      ...valid,
      client: "Acme",
      brand: "Acme Cola",
      description: { type: "doc", content: [] },
      shootDates: [{ start: "2026-01-01", end: "2026-01-03" }],
    }
    expect(projectCreateSchema.parse(full)).toEqual(full)
  })

  it("rejects an empty or overlong title", () => {
    expect(projectCreateSchema.safeParse({ ...valid, title: "" }).success).toBe(false)
    expect(projectCreateSchema.safeParse({ ...valid, title: "x".repeat(201) }).success).toBe(false)
    expect(projectCreateSchema.safeParse({ ...valid, title: "x".repeat(200) }).success).toBe(true)
  })

  it("rejects an unknown project type", () => {
    expect(projectCreateSchema.safeParse({ ...valid, type: "SITCOM" }).success).toBe(false)
  })

  it("rejects malformed shoot date ranges", () => {
    expect(projectCreateSchema.safeParse({ ...valid, shootDates: [{ start: "2026-01-01" }] }).success).toBe(false)
  })
})

describe("projectCreateFromTemplateSchema", () => {
  it("accepts clone and demo sources", () => {
    for (const source of ["clone", "demo"] as const) {
      expect(projectCreateFromTemplateSchema.safeParse({ title: "Copy", source, sourceProjectId: "p1" }).success).toBe(true)
    }
  })

  it("rejects an unknown source or missing sourceProjectId", () => {
    expect(projectCreateFromTemplateSchema.safeParse({ title: "Copy", source: "blank", sourceProjectId: "p1" }).success).toBe(false)
    expect(projectCreateFromTemplateSchema.safeParse({ title: "Copy", source: "clone" }).success).toBe(false)
  })
})

describe("projectUpdateSchema", () => {
  it("accepts a partial update including status", () => {
    const parsed = projectUpdateSchema.parse({ projectId: "p1", data: { status: "PRODUCTION" } })
    expect(parsed.data).toEqual({ status: "PRODUCTION" })
  })

  it("accepts an empty data object", () => {
    expect(projectUpdateSchema.safeParse({ projectId: "p1", data: {} }).success).toBe(true)
  })

  it("still validates the fields that are present", () => {
    expect(projectUpdateSchema.safeParse({ projectId: "p1", data: { title: "" } }).success).toBe(false)
    expect(projectUpdateSchema.safeParse({ projectId: "p1", data: { status: "WRAPPED" } }).success).toBe(false)
  })
})

describe("member schemas", () => {
  it("memberAddSchema requires a valid email and full permission set", () => {
    const valid = { projectId: "p1", email: "dop@example.com", projectRole: "DoP", permissions: READ_ONLY_PERMISSIONS }
    expect(memberAddSchema.safeParse(valid).success).toBe(true)
    expect(memberAddSchema.safeParse({ ...valid, email: "not-an-email" }).success).toBe(false)
    expect(memberAddSchema.safeParse({ ...valid, projectRole: "" }).success).toBe(false)
    expect(memberAddSchema.safeParse({ ...valid, permissions: {} }).success).toBe(false)
  })

  it("memberUpdateSchema makes role and permissions optional", () => {
    expect(memberUpdateSchema.safeParse({ projectId: "p1", memberId: "m1" }).success).toBe(true)
    expect(memberUpdateSchema.safeParse({ projectId: "p1" }).success).toBe(false)
  })
})
