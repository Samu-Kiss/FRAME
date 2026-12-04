import { describe, it, expect } from "vitest"
import { toExportStatus, type ExportJobRow, type QueueJobInfo } from "./exportStatus.js"

const row = (over: Partial<ExportJobRow> = {}): ExportJobRow => ({
  status: "QUEUED",
  fileUrl: null,
  error: null,
  ...over,
})
const info = (over: Partial<QueueJobInfo> = {}): QueueJobInfo => ({ state: "waiting", progress: 0, ...over })

describe("toExportStatus", () => {
  it("DONE row wins and exposes the signed URL", () => {
    expect(toExportStatus(row({ status: "DONE", fileUrl: "https://s/x.pdf" }), null)).toEqual({
      state: "completed",
      progress: 100,
      url: "https://s/x.pdf",
      filename: undefined,
    })
  })

  it("DONE row picks up the filename from the job result when still present", () => {
    const s = toExportStatus(
      row({ status: "DONE", fileUrl: "https://s/x.pdf" }),
      info({ state: "completed", result: { url: "https://s/x.pdf", filename: "x.pdf" } }),
    )
    expect(s.filename).toBe("x.pdf")
  })

  it("FAILED row reports the stored error, falling back to the job reason", () => {
    expect(toExportStatus(row({ status: "FAILED", error: "boom" }), null)).toMatchObject({ state: "failed", error: "boom" })
    expect(toExportStatus(row({ status: "FAILED" }), info({ state: "failed", failedReason: "redis" }))).toMatchObject({
      state: "failed",
      error: "redis",
    })
    expect(toExportStatus(row({ status: "FAILED" }), null).error).toBe("EXPORT_FAILED")
  })

  it("maps BullMQ waiting/delayed/prioritized to queued", () => {
    for (const state of ["waiting", "delayed", "prioritized", "waiting-children", "unknown"]) {
      expect(toExportStatus(row(), info({ state })).state).toBe("queued")
    }
  })

  it("maps active with clamped, rounded progress", () => {
    expect(toExportStatus(row({ status: "PROCESSING" }), info({ state: "active", progress: 70.4 }))).toEqual({
      state: "active",
      progress: 70,
    })
    expect(toExportStatus(row(), info({ state: "active", progress: 250 })).progress).toBe(100)
    expect(toExportStatus(row(), info({ state: "active", progress: Number.NaN })).progress).toBe(0)
  })

  it("job completed before the row update landed → completed from the job result", () => {
    expect(
      toExportStatus(row({ status: "PROCESSING" }), info({ state: "completed", result: { url: "u", filename: "f" } })),
    ).toEqual({ state: "completed", progress: 100, url: "u", filename: "f" })
    // …but never claims completion without a URL
    expect(toExportStatus(row({ status: "PROCESSING" }), info({ state: "completed", result: null })).state).toBe("active")
  })

  it("job failed in BullMQ → failed", () => {
    expect(toExportStatus(row({ status: "PROCESSING" }), info({ state: "failed", failedReason: "x" }))).toEqual({
      state: "failed",
      progress: 0,
      error: "x",
    })
  })

  it("without queue info falls back to the row status", () => {
    expect(toExportStatus(row({ status: "QUEUED" }), null).state).toBe("queued")
    expect(toExportStatus(row({ status: "PROCESSING" }), null).state).toBe("active")
  })
})
