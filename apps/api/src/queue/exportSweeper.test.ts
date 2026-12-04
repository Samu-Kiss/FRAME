import { describe, it, expect, vi } from "vitest"
import { EXPORT_STALE_MS, EXPORT_TIMED_OUT, isStaleExport, sweepStaleExportJobs } from "./exportSweeper.js"
import { toExportStatus } from "./exportStatus.js"

const NOW = Date.UTC(2026, 11, 5, 12, 0, 0)

describe("isStaleExport", () => {
  it("flags non-terminal rows older than the threshold", () => {
    const old = new Date(NOW - EXPORT_STALE_MS - 1)
    expect(isStaleExport({ status: "QUEUED", createdAt: old }, NOW)).toBe(true)
    expect(isStaleExport({ status: "PROCESSING", createdAt: old }, NOW)).toBe(true)
  })

  it("never flags fresh or terminal rows", () => {
    expect(isStaleExport({ status: "PROCESSING", createdAt: new Date(NOW - 60_000) }, NOW)).toBe(false)
    expect(isStaleExport({ status: "DONE", createdAt: new Date(0) }, NOW)).toBe(false)
    expect(isStaleExport({ status: "FAILED", createdAt: new Date(0) }, NOW)).toBe(false)
  })
})

describe("sweepStaleExportJobs", () => {
  it("marks old QUEUED/PROCESSING rows FAILED with EXPORT_TIMED_OUT, scoped to the project", async () => {
    const updateMany = vi.fn(async () => ({ count: 2 }))
    const n = await sweepStaleExportJobs({ exportJob: { updateMany } } as never, { projectId: "p1", now: NOW })
    expect(n).toBe(2)
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        projectId: "p1",
        status: { in: ["QUEUED", "PROCESSING"] },
        createdAt: { lt: new Date(NOW - EXPORT_STALE_MS) },
      },
      data: { status: "FAILED", error: EXPORT_TIMED_OUT, completedAt: new Date(NOW) },
    })
  })

  it("never throws (a failed sweep must not break exports.status)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const updateMany = vi.fn(async () => {
      throw new Error("db down")
    })
    await expect(sweepStaleExportJobs({ exportJob: { updateMany } } as never)).resolves.toBe(0)
  })
})

describe("toExportStatus — stale rows", () => {
  it("a stale row with no live queue job reports failed instead of spinning forever", () => {
    const createdAt = new Date(NOW - EXPORT_STALE_MS - 1)
    expect(toExportStatus({ status: "PROCESSING", fileUrl: null, error: null, createdAt }, null, NOW)).toEqual({
      state: "failed",
      progress: 0,
      error: EXPORT_TIMED_OUT,
    })
    expect(toExportStatus({ status: "QUEUED", fileUrl: null, error: null, createdAt }, null, NOW).state).toBe("failed")
  })

  it("a fresh row without queue info still reports queued/active", () => {
    const createdAt = new Date(NOW - 1_000)
    expect(toExportStatus({ status: "QUEUED", fileUrl: null, error: null, createdAt }, null, NOW).state).toBe("queued")
    expect(toExportStatus({ status: "PROCESSING", fileUrl: null, error: null, createdAt }, null, NOW).state).toBe("active")
  })
})
