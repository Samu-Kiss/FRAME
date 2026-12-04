import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mocks = vi.hoisted(() => ({
  renderAndUpload: vi.fn(async () => ({ url: "https://signed/x.pdf", filename: "x.pdf" })),
  add: vi.fn(async (_n: string, _d: unknown, opts: { jobId: string }) => ({ id: opts.jobId })),
  getJob: vi.fn(),
}))

vi.mock("bullmq", () => ({
  Queue: class {
    add = mocks.add
    getJob = mocks.getJob
    close = async () => {}
  },
  Worker: class {},
  UnrecoverableError: class extends Error {},
}))
vi.mock("../lib/storage.js", () => ({ uploadExport: vi.fn() }))
vi.mock("../services/exportRunner.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/exportRunner.js")>()),
  renderAndUpload: mocks.renderAndUpload,
}))

import { exportsRouter } from "./exports.js"
import { closeExportQueue } from "../queue/exportQueue.js"

function makePrisma(over: { member?: boolean } = {}) {
  return {
    user: { upsert: vi.fn(async () => ({ id: "u1", email: "a@b.c", name: "A", plan: "PRO" })) },
    projectMember: {
      findUnique: vi.fn(async () => (over.member === false ? null : { isAdmin: true, permissions: {} })),
    },
    exportJob: {
      count: vi.fn(async () => 0),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "job_1", ...data })),
      update: vi.fn(async () => ({})),
      findFirst: vi.fn(),
    },
  }
}

const callerFor = (prisma: ReturnType<typeof makePrisma>) =>
  exportsRouter.createCaller({ user: { id: "u1", email: "a@b.c", name: "A" }, prisma: prisma as never, ip: "127.0.0.1" })

const ORIGINAL = process.env.REDIS_URL

beforeEach(() => vi.clearAllMocks())
afterEach(async () => {
  await closeExportQueue()
  if (ORIGINAL === undefined) delete process.env.REDIS_URL
  else process.env.REDIS_URL = ORIGINAL
})

describe("exports.request — mode selection", () => {
  it("without REDIS_URL renders synchronously and returns the URL (unchanged behaviour)", async () => {
    delete process.env.REDIS_URL
    const prisma = makePrisma()
    const res = await callerFor(prisma).request({ projectId: "p1", type: "SHOT_LIST", format: "pdf" })

    expect(res).toEqual({ mode: "sync", jobId: "job_1", url: "https://signed/x.pdf", filename: "x.pdf" })
    expect(mocks.add).not.toHaveBeenCalled()
    expect(prisma.exportJob.create.mock.calls[0]![0].data.status).toBe("PROCESSING")
    expect(prisma.exportJob.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "DONE", fileUrl: "https://signed/x.pdf" }) }),
    )
  })

  it("sync mode marks the row FAILED and rethrows on render errors", async () => {
    delete process.env.REDIS_URL
    mocks.renderAndUpload.mockRejectedValueOnce(new Error("render broke"))
    const prisma = makePrisma()
    await expect(callerFor(prisma).request({ projectId: "p1", type: "SCRIPT", format: "pdf" })).rejects.toThrow("render broke")
    expect(prisma.exportJob.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "FAILED", error: "render broke" } }),
    )
  })

  it("with REDIS_URL enqueues an ids-only job and returns just the jobId", async () => {
    process.env.REDIS_URL = "redis://localhost:6379"
    const prisma = makePrisma()
    const res = await callerFor(prisma).request({ projectId: "p1", type: "SHOT_LIST", format: "csv" })

    expect(res).toEqual({ mode: "queued", jobId: "job_1" })
    expect(mocks.renderAndUpload).not.toHaveBeenCalled()
    expect(prisma.exportJob.create.mock.calls[0]![0].data.status).toBe("QUEUED")
    expect(mocks.add).toHaveBeenCalledWith("render", { exportJobId: "job_1", format: "csv" }, expect.objectContaining({ jobId: "job_1" }))
  })

  it("queued mode rejects inputs that can never render before enqueueing", async () => {
    process.env.REDIS_URL = "redis://localhost:6379"
    const prisma = makePrisma()
    await expect(callerFor(prisma).request({ projectId: "p1", type: "CALL_SHEET", format: "pdf" })).rejects.toThrow(
      "ENTITY_REQUIRED:productionDay",
    )
    expect(prisma.exportJob.create).not.toHaveBeenCalled()
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it("queued mode marks the row FAILED when Redis is unreachable", async () => {
    process.env.REDIS_URL = "redis://localhost:6379"
    mocks.add.mockRejectedValueOnce(new Error("ECONNREFUSED"))
    vi.spyOn(console, "error").mockImplementation(() => {})
    const prisma = makePrisma()
    await expect(callerFor(prisma).request({ projectId: "p1", type: "SCRIPT", format: "pdf" })).rejects.toThrow(
      "EXPORT_QUEUE_UNAVAILABLE",
    )
    expect(prisma.exportJob.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "FAILED", error: "EXPORT_QUEUE_UNAVAILABLE" } }),
    )
  })
})

describe("exports.status", () => {
  it("requires project membership", async () => {
    const prisma = makePrisma({ member: false })
    await expect(callerFor(prisma).status({ projectId: "p1", jobId: "job_1" })).rejects.toThrow("NOT_A_MEMBER")
    expect(prisma.exportJob.findFirst).not.toHaveBeenCalled()
  })

  it("scopes the lookup to the caller's project (no cross-project job ids)", async () => {
    const prisma = makePrisma()
    prisma.exportJob.findFirst.mockResolvedValueOnce(null)
    await expect(callerFor(prisma).status({ projectId: "p1", jobId: "other_job" })).rejects.toThrow(
      "ENTITY_NOT_FOUND:exportJob",
    )
    expect(prisma.exportJob.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: "other_job", projectId: "p1" } }),
    )
  })

  it("returns live progress from the queue while running", async () => {
    process.env.REDIS_URL = "redis://localhost:6379"
    const prisma = makePrisma()
    prisma.exportJob.findFirst.mockResolvedValueOnce({ status: "PROCESSING", fileUrl: null, error: null })
    mocks.getJob.mockResolvedValueOnce({ getState: async () => "active", progress: 70, returnvalue: null })
    expect(await callerFor(prisma).status({ projectId: "p1", jobId: "job_1" })).toEqual({ state: "active", progress: 70 })
  })

  it("returns the URL from the row once done, without touching Redis", async () => {
    process.env.REDIS_URL = "redis://localhost:6379"
    const prisma = makePrisma()
    prisma.exportJob.findFirst.mockResolvedValueOnce({ status: "DONE", fileUrl: "https://signed/x.pdf", error: null })
    expect(await callerFor(prisma).status({ projectId: "p1", jobId: "job_1" })).toMatchObject({
      state: "completed",
      url: "https://signed/x.pdf",
    })
    expect(mocks.getJob).not.toHaveBeenCalled()
  })

  it("degrades to the row status if the queue lookup fails", async () => {
    process.env.REDIS_URL = "redis://localhost:6379"
    vi.spyOn(console, "error").mockImplementation(() => {})
    const prisma = makePrisma()
    prisma.exportJob.findFirst.mockResolvedValueOnce({ status: "QUEUED", fileUrl: null, error: null })
    mocks.getJob.mockRejectedValueOnce(new Error("ECONNREFUSED"))
    expect(await callerFor(prisma).status({ projectId: "p1", jobId: "job_1" })).toEqual({ state: "queued", progress: 0 })
  })
})
