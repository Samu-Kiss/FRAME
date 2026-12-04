import { describe, it, expect } from "vitest"
import { timeSchema } from "./enums.js"
import {
  productionDayCreateSchema,
  productionDayUpdateSchema,
  scheduleBlockCreateSchema,
  scheduleBlockUpdateSchema,
  crewCallSetSchema,
  talentCallSetSchema,
} from "./productionDay.js"

describe("timeSchema (HH:MM)", () => {
  it.each(["00:00", "07:30", "12:05", "23:59"])("accepts %s", (t) => {
    expect(timeSchema.safeParse(t).success).toBe(true)
  })

  it.each(["24:00", "7:30", "07:60", "07:30:00", "0730", ""])("rejects %s", (t) => {
    expect(timeSchema.safeParse(t).success).toBe(false)
  })
})

describe("productionDayCreateSchema", () => {
  const valid = { projectId: "p1", date: "2026-02-10", generalCallTime: "06:30" }

  it("accepts a minimal day", () => {
    expect(productionDayCreateSchema.parse(valid)).toEqual(valid)
  })

  it("accepts notes and locations", () => {
    expect(
      productionDayCreateSchema.safeParse({ ...valid, generalNotes: { type: "doc" }, locationIds: ["l1"] }).success
    ).toBe(true)
  })

  it("rejects an invalid call time", () => {
    expect(productionDayCreateSchema.safeParse({ ...valid, generalCallTime: "6:30am" }).success).toBe(false)
  })

  it("requires a date", () => {
    const { date: _d, ...noDate } = valid
    expect(productionDayCreateSchema.safeParse(noDate).success).toBe(false)
  })
})

describe("productionDayUpdateSchema", () => {
  it("accepts a status-only update", () => {
    expect(
      productionDayUpdateSchema.safeParse({ projectId: "p1", productionDayId: "d1", data: { status: "COMPLETED" } }).success
    ).toBe(true)
  })

  it("rejects unknown status", () => {
    expect(
      productionDayUpdateSchema.safeParse({ projectId: "p1", productionDayId: "d1", data: { status: "CANCELLED" } }).success
    ).toBe(false)
  })
})

describe("scheduleBlockCreateSchema", () => {
  const valid = {
    projectId: "p1",
    productionDayId: "d1",
    startTime: "08:00",
    endTime: "10:00",
    type: "SHOOTING" as const,
    label: "Scene 4 — rooftop",
  }

  it("accepts a minimal block", () => {
    expect(scheduleBlockCreateSchema.parse(valid)).toEqual(valid)
  })

  it("accepts parallel blocks with shots", () => {
    expect(
      scheduleBlockCreateSchema.safeParse({
        ...valid, parallel: true, parallelGroupId: "g1", order: 2, shotIds: ["s1", "s2"], notes: null,
      }).success
    ).toBe(true)
  })

  it("rejects non-integer order, bad type, empty label, bad times", () => {
    expect(scheduleBlockCreateSchema.safeParse({ ...valid, order: 1.5 }).success).toBe(false)
    expect(scheduleBlockCreateSchema.safeParse({ ...valid, type: "NAP" }).success).toBe(false)
    expect(scheduleBlockCreateSchema.safeParse({ ...valid, label: "" }).success).toBe(false)
    expect(scheduleBlockCreateSchema.safeParse({ ...valid, endTime: "25:00" }).success).toBe(false)
  })

  it("rejects overlong notes", () => {
    expect(scheduleBlockCreateSchema.safeParse({ ...valid, notes: "x".repeat(1001) }).success).toBe(false)
  })
})

describe("scheduleBlockUpdateSchema", () => {
  it("drops immutable keys from the data patch", () => {
    const parsed = scheduleBlockUpdateSchema.parse({
      projectId: "p1",
      blockId: "b1",
      data: { productionDayId: "other", shotIds: ["s9"], label: "Lunch" },
    })
    expect(parsed.data).toEqual({ label: "Lunch" })
  })
})

describe("call sheets", () => {
  it("crewCallSetSchema accepts department-only or person calls", () => {
    expect(
      crewCallSetSchema.safeParse({
        projectId: "p1",
        productionDayId: "d1",
        calls: [
          { department: "PHOTOGRAPHY", callTime: "06:00" },
          { personId: "per1", callTime: "06:30" },
        ],
      }).success
    ).toBe(true)
  })

  it("crewCallSetSchema rejects an unknown department", () => {
    expect(
      crewCallSetSchema.safeParse({
        projectId: "p1", productionDayId: "d1", calls: [{ department: "CATERING", callTime: "06:00" }],
      }).success
    ).toBe(false)
  })

  it("talentCallSetSchema requires personId and validates every time", () => {
    const base = { projectId: "p1", productionDayId: "d1" }
    expect(
      talentCallSetSchema.safeParse({
        ...base, calls: [{ personId: "t1", callTime: "07:00", makeupCallTime: "07:15", wrapTime: null }],
      }).success
    ).toBe(true)
    expect(talentCallSetSchema.safeParse({ ...base, calls: [{ callTime: "07:00" }] }).success).toBe(false)
    expect(
      talentCallSetSchema.safeParse({ ...base, calls: [{ personId: "t1", callTime: "07:00", onSetTime: "7am" }] }).success
    ).toBe(false)
  })
})
