import { describe, it, expect, vi, beforeEach } from "vitest"
import { TRPCError } from "@trpc/server"

const mocks = vi.hoisted(() => ({
  renderAndUpload: vi.fn(),
}))

vi.mock("bullmq", () => ({
  Queue: class {},
  Worker: class {},
  UnrecoverableError: class UnrecoverableError extends Error {
    override name = "UnrecoverableError"
  },
}))
vi.mock("@frame/db", () => ({ prisma: {} }))
vi.mock("../services/exportRunner.js", () => ({ renderAndUpload: mocks.renderAndUpload }))

import { processExportJob } from "./exportWorker.js"

const ROW = {
  id: "job_1",
  projectId: "p1",
  userId: "u1",
  type: "SHOT_LIST",
  entityId: null,
  status: "QUEUED",
}

const FULL_PERMS = {
  canEditScript: false, canEditShotlist: false, canEditCameraData: false,
  canEditSchedule: false, canEditPeople: false, canEditLocations: false,
  canEditStyling: false, canEditProps: false, canExport: true,
  canManageMembers: false, isAdmin: false,
}

function makeDb(membership: unknown = { isAdmin: false, permissions: FULL_PERMS }, row: unknown = ROW) {
  return {
    exportJob: {
      findUnique: vi.fn(async () => row),
      update: vi.fn(async () => ({})),
    },
    projectMember: { findUnique: vi.fn(async () => membership) },
  }
}

function makeJob(over: { attemptsMade?: number; attempts?: number } = {}) {
  return {
    data: { exportJobId: "job_1", format: "pdf" as const },
    attemptsMade: over.attemptsMade ?? 0,
    opts: { attempts: over.attempts ?? 3 },
    updateProgress: vi.fn(async () => {}),
  }
}

const statuses = (db: ReturnType<typeof makeDb>) =>
  db.exportJob.update.mock.calls.map((c) => (c as unknown as [{ data: { status: string } }])[0].data.status)

beforeEach(() => vi.clearAllMocks())

describe("processExportJob", () => {
  it("re-reads the spec from the row, reports progress and marks DONE", async () => {
    mocks.renderAndUpload.mockImplementationOnce(async (_spec, onProgress) => {
      await onProgress(10)
      await onProgress(100)
      return { url: "https://signed", filename: "shotlist.pdf" }
    })
    const db = makeDb()
    const job = makeJob()
    const res = await processExportJob(job, db as never)

    expect(res).toEqual({ url: "https://signed", filename: "shotlist.pdf" })
    expect(mocks.renderAndUpload).toHaveBeenCalledWith(
      { projectId: "p1", type: "SHOT_LIST", entityId: null, format: "pdf" },
      expect.any(Function),
    )
    expect(job.updateProgress).toHaveBeenCalledWith(10)
    expect(job.updateProgress).toHaveBeenCalledWith(100)
    expect(statuses(db)).toEqual(["PROCESSING", "DONE"])
  })

  it("is unrecoverable when the ExportJob row is gone", async () => {
    const db = makeDb(undefined, null)
    await expect(processExportJob(makeJob(), db as never)).rejects.toMatchObject({ name: "UnrecoverableError" })
    expect(mocks.renderAndUpload).not.toHaveBeenCalled()
  })

  it("re-checks export permission and fails permanently when revoked", async () => {
    const db = makeDb({ isAdmin: false, permissions: { ...FULL_PERMS, canExport: false } })
    await expect(processExportJob(makeJob(), db as never)).rejects.toMatchObject({
      name: "UnrecoverableError",
      message: "MISSING_PERMISSION:canExport",
    })
    expect(statuses(db)).toEqual(["FAILED"])
    expect(mocks.renderAndUpload).not.toHaveBeenCalled()
  })

  it("fails permanently when the requester left the project", async () => {
    const db = makeDb(null)
    await expect(processExportJob(makeJob(), db as never)).rejects.toMatchObject({ name: "UnrecoverableError" })
    expect(mocks.renderAndUpload).not.toHaveBeenCalled()
  })

  it("lets admins export regardless of the canExport flag", async () => {
    mocks.renderAndUpload.mockResolvedValueOnce({ url: "u", filename: "f" })
    const db = makeDb({ isAdmin: true, permissions: { ...FULL_PERMS, canExport: false } })
    await expect(processExportJob(makeJob(), db as never)).resolves.toEqual({ url: "u", filename: "f" })
  })

  it("transient error before the last attempt: rethrows for retry, row not FAILED", async () => {
    mocks.renderAndUpload.mockRejectedValueOnce(new Error("storage hiccup"))
    const db = makeDb()
    await expect(processExportJob(makeJob({ attemptsMade: 0, attempts: 3 }), db as never)).rejects.toThrow("storage hiccup")
    expect(statuses(db)).toEqual(["PROCESSING"])
  })

  it("transient error on the last attempt marks the row FAILED", async () => {
    mocks.renderAndUpload.mockRejectedValueOnce(new Error("storage hiccup"))
    const db = makeDb()
    await expect(processExportJob(makeJob({ attemptsMade: 2, attempts: 3 }), db as never)).rejects.toThrow("storage hiccup")
    expect(statuses(db)).toEqual(["PROCESSING", "FAILED"])
  })

  it("validation errors are not retried", async () => {
    mocks.renderAndUpload.mockRejectedValueOnce(new TRPCError({ code: "BAD_REQUEST", message: "ENTITY_REQUIRED:shot" }))
    const db = makeDb()
    await expect(processExportJob(makeJob(), db as never)).rejects.toMatchObject({
      name: "UnrecoverableError",
      message: "ENTITY_REQUIRED:shot",
    })
    expect(statuses(db)).toEqual(["PROCESSING", "FAILED"])
  })
})
