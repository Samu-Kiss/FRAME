import { describe, it, expect } from "vitest"
import { taskCreateSchema, taskUpdateSchema } from "./task.js"

describe("taskCreateSchema", () => {
  const valid = { projectId: "p1", title: "Scout rooftop" }

  it("accepts a minimal task without inventing defaults", () => {
    const parsed = taskCreateSchema.parse(valid)
    expect(parsed).toEqual(valid)
    expect(parsed.status).toBeUndefined()
    expect(parsed.priority).toBeUndefined()
  })

  it("accepts a fully specified task", () => {
    const full = {
      ...valid,
      personId: "person1",
      assigneeIds: ["a", "b"],
      description: { type: "doc" },
      status: "IN_PROGRESS",
      priority: "URGENT",
      dueDate: "2026-03-01T10:00:00.000Z",
      linkedEntityType: "scene",
      linkedEntityId: "s1",
      propId: "prop1",
      locationId: "loc1",
    }
    expect(taskCreateSchema.safeParse(full).success).toBe(true)
  })

  it("allows nullable relations to be cleared", () => {
    const parsed = taskCreateSchema.parse({ ...valid, personId: null, dueDate: null, propId: null })
    expect(parsed.personId).toBeNull()
    expect(parsed.dueDate).toBeNull()
  })

  it("rejects an empty or overlong title", () => {
    expect(taskCreateSchema.safeParse({ ...valid, title: "" }).success).toBe(false)
    expect(taskCreateSchema.safeParse({ ...valid, title: "x".repeat(301) }).success).toBe(false)
  })

  it("rejects unknown status / priority", () => {
    expect(taskCreateSchema.safeParse({ ...valid, status: "ARCHIVED" }).success).toBe(false)
    expect(taskCreateSchema.safeParse({ ...valid, priority: "CRITICAL" }).success).toBe(false)
  })

  it("requires dueDate to be an ISO datetime", () => {
    expect(taskCreateSchema.safeParse({ ...valid, dueDate: "2026-03-01" }).success).toBe(false)
    expect(taskCreateSchema.safeParse({ ...valid, dueDate: "tomorrow" }).success).toBe(false)
  })

  it("requires projectId", () => {
    expect(taskCreateSchema.safeParse({ title: "x" }).success).toBe(false)
  })
})

describe("taskUpdateSchema", () => {
  it("accepts a partial data patch", () => {
    const parsed = taskUpdateSchema.parse({ projectId: "p1", taskId: "t1", data: { status: "DONE" } })
    expect(parsed.data).toEqual({ status: "DONE" })
  })

  it("strips projectId/assigneeIds from the data patch", () => {
    const parsed = taskUpdateSchema.parse({
      projectId: "p1",
      taskId: "t1",
      data: { projectId: "other", assigneeIds: ["x"], title: "Renamed" },
    })
    expect(parsed.data).toEqual({ title: "Renamed" })
  })

  it("carries assigneeIds at the top level", () => {
    const parsed = taskUpdateSchema.parse({ projectId: "p1", taskId: "t1", data: {}, assigneeIds: ["a"] })
    expect(parsed.assigneeIds).toEqual(["a"])
  })

  it("requires taskId", () => {
    expect(taskUpdateSchema.safeParse({ projectId: "p1", data: {} }).success).toBe(false)
  })
})
