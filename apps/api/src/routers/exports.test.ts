import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const mocks = vi.hoisted(() => ({
  renderAndUpload: vi.fn(async () => ({ url: "https://signed/x.pdf", filename: "x.pdf", storagePath: "exports/p1/x.pdf" })),
  signExportPath: vi.fn(async (path: string) => `https://fresh/${path}`),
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
  signExportPath: mocks.signExportPath,
}))

import { exportsRouter, startOfUtcDay } from "./exports.js"
import { closeExportQueue } from "../queue/exportQueue.js"

const MEMBER_PERMS = {
  canEditScript: false, canEditShotlist: false, canEditCameraData: false,
  canEditSchedule: false, canEditPeople: false, canEditLocations: false,
  canEditStyling: false, canEditProps: false, canExport: false,
  canManageMembers: false, isAdmin: false,
}

function makePrisma(over: { member?: boolean; membership?: unknown; plan?: string; todayCount?: number } = {}) {
  const prisma = {
    user: { upsert: vi.fn(async () => ({ id: "u1", email: "a@b.c", name: "A", plan: over.plan ?? "PRO" })) },
    projectMember: {
      findUnique: vi.fn(async () => (over.member === false ? null : (over.membership ?? { isAdmin: true, permissions: {} }))),
    },
    exportJob: {
      count: vi.fn(async () => over.todayCount ?? 0),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "job_1", ...data })),
      update: vi.fn(async () => ({})),
      updateMany: vi.fn(async () => ({ count: 0 })),
      findFirst: vi.fn(),
      findMany: vi.fn(async () => [] as unknown[]),
    },
    $executeRaw: vi.fn(async () => 1),
    $transaction: vi.fn(),
  }
  prisma.$transaction.mockImplementation(async (fn: (tx: typeof prisma) => unknown) => fn(prisma))
  return prisma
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

  it("re-signs DONE rows from storagePath (stored URLs expire after 1h)", async () => {
    const prisma = makePrisma()
    prisma.exportJob.findFirst.mockResolvedValueOnce({
      status: "DONE", fileUrl: "https://expired", storagePath: "exports/p1/x.pdf", error: null, userId: "u1", createdAt: new Date(),
    })
    expect(await callerFor(prisma).status({ projectId: "p1", jobId: "job_1" })).toMatchObject({
      state: "completed",
      url: "https://fresh/exports/p1/x.pdf",
    })
  })

  it("sweeps stale rows of the project before reading", async () => {
    const prisma = makePrisma()
    prisma.exportJob.findFirst.mockResolvedValueOnce({ status: "FAILED", fileUrl: null, error: "EXPORT_TIMED_OUT", userId: "u1" })
    expect(await callerFor(prisma).status({ projectId: "p1", jobId: "job_1" })).toMatchObject({ state: "failed", error: "EXPORT_TIMED_OUT" })
    expect(prisma.exportJob.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ projectId: "p1" }), data: expect.objectContaining({ error: "EXPORT_TIMED_OUT" }) }),
    )
  })
})

describe("exports.request — daily quota", () => {
  it("counts only non-FAILED rows since midnight UTC, under a per-user advisory lock", async () => {
    delete process.env.REDIS_URL
    const prisma = makePrisma()
    await callerFor(prisma).request({ projectId: "p1", type: "SHOT_LIST", format: "pdf" })
    expect(prisma.$transaction).toHaveBeenCalled()
    expect(prisma.$executeRaw).toHaveBeenCalled()
    expect(prisma.exportJob.count).toHaveBeenCalledWith({
      where: { userId: "u1", createdAt: { gte: startOfUtcDay() }, status: { not: "FAILED" } },
    })
  })

  it("rejects once the plan's daily limit is reached, without creating a row", async () => {
    delete process.env.REDIS_URL
    const prisma = makePrisma({ todayCount: 100 })
    await expect(callerFor(prisma).request({ projectId: "p1", type: "SHOT_LIST", format: "pdf" })).rejects.toThrow(
      "PLAN_LIMIT_EXCEEDED:exports_per_day",
    )
    expect(prisma.exportJob.create).not.toHaveBeenCalled()
  })

  it("startOfUtcDay is the UTC calendar day, independent of the server time zone", () => {
    expect(startOfUtcDay(new Date("2026-12-05T23:30:00-05:00")).toISOString()).toBe("2026-12-06T00:00:00.000Z")
    expect(startOfUtcDay(new Date("2026-12-05T00:10:00Z")).toISOString()).toBe("2026-12-05T00:00:00.000Z")
  })

  it("sync mode persists storagePath and maps permanent DomainErrors to client errors", async () => {
    delete process.env.REDIS_URL
    const prisma = makePrisma()
    await callerFor(prisma).request({ projectId: "p1", type: "SHOT_LIST", format: "pdf" })
    expect(prisma.exportJob.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ storagePath: "exports/p1/x.pdf" }) }),
    )

    const { DomainError } = await import("../services/errors.js")
    mocks.renderAndUpload.mockRejectedValueOnce(new DomainError("ENTITY_NOT_FOUND:productionDay", { permanent: true }))
    await expect(
      callerFor(makePrisma()).request({ projectId: "p1", type: "CALL_SHEET", format: "pdf", entityId: "d1" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:productionDay" })
  })
})

describe("exports.list", () => {
  const rows = [
    { id: "a", userId: "u1", status: "DONE", fileUrl: "https://old-a", storagePath: "exports/p1/a.pdf", user: { name: "Me" } },
    { id: "b", userId: "u2", status: "DONE", fileUrl: "https://old-b", storagePath: "exports/p1/b.pdf", user: { name: "Other" } },
    { id: "c", userId: "u2", status: "DONE", fileUrl: "https://legacy-c", storagePath: null, user: { name: "Other" } },
  ]

  it("hides other members' download links from members without canExport", async () => {
    const prisma = makePrisma({ membership: { isAdmin: false, permissions: MEMBER_PERMS } })
    prisma.exportJob.findMany.mockResolvedValueOnce(rows)
    const list = await callerFor(prisma).list({ projectId: "p1" })
    expect(list.map((j) => j.fileUrl)).toEqual(["https://fresh/exports/p1/a.pdf", null, null])
    expect(list[0]).not.toHaveProperty("storagePath")
  })

  it("members with canExport see every link, re-signed (legacy rows keep their stored URL)", async () => {
    const prisma = makePrisma({ membership: { isAdmin: false, permissions: { ...MEMBER_PERMS, canExport: true } } })
    prisma.exportJob.findMany.mockResolvedValueOnce(rows)
    const list = await callerFor(prisma).list({ projectId: "p1" })
    expect(list.map((j) => j.fileUrl)).toEqual([
      "https://fresh/exports/p1/a.pdf",
      "https://fresh/exports/p1/b.pdf",
      "https://legacy-c",
    ])
  })
})
