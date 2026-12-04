import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

const bull = vi.hoisted(() => ({
  ctor: vi.fn(),
  add: vi.fn(async (_name: string, _data: unknown, opts: { jobId: string }) => ({ id: opts.jobId })),
  getJob: vi.fn(),
  close: vi.fn(async () => {}),
}))

vi.mock("bullmq", () => ({
  Queue: class {
    add = bull.add
    getJob = bull.getJob
    close = bull.close
    constructor(...args: unknown[]) {
      bull.ctor(...args)
    }
  },
}))

import {
  EXPORT_JOB_OPTIONS,
  EXPORT_QUEUE_NAME,
  closeExportQueue,
  enqueueExport,
  getExportMode,
  getExportQueue,
  getQueueJobInfo,
} from "./exportQueue.js"

const ORIGINAL = process.env.REDIS_URL

beforeEach(() => {
  vi.clearAllMocks()
  process.env.REDIS_URL = "redis://localhost:6379"
})

afterEach(async () => {
  await closeExportQueue()
  if (ORIGINAL === undefined) delete process.env.REDIS_URL
  else process.env.REDIS_URL = ORIGINAL
})

describe("getExportMode", () => {
  it("is sync when REDIS_URL is unset or blank", () => {
    expect(getExportMode("")).toBe("sync")
    delete process.env.REDIS_URL
    expect(getExportMode()).toBe("sync")
    process.env.REDIS_URL = "   "
    expect(getExportMode()).toBe("sync")
  })

  it("is queued when REDIS_URL is set", () => {
    expect(getExportMode("redis://x:6379")).toBe("queued")
    expect(getExportMode()).toBe("queued")
  })
})

describe("getExportQueue", () => {
  it("refuses to build a queue without REDIS_URL", () => {
    delete process.env.REDIS_URL
    expect(() => getExportQueue()).toThrow(/REDIS_URL/)
    expect(bull.ctor).not.toHaveBeenCalled()
  })

  it("is a lazy singleton wired to REDIS_URL", () => {
    const a = getExportQueue()
    const b = getExportQueue()
    expect(a).toBe(b)
    expect(bull.ctor).toHaveBeenCalledTimes(1)
    expect(bull.ctor).toHaveBeenCalledWith(
      EXPORT_QUEUE_NAME,
      expect.objectContaining({
        connection: { url: "redis://localhost:6379", maxRetriesPerRequest: null },
        defaultJobOptions: EXPORT_JOB_OPTIONS,
      }),
    )
  })
})

describe("enqueueExport", () => {
  it("adds an ids-only payload keyed by the ExportJob id, with retries and cleanup", async () => {
    const id = await enqueueExport({ exportJobId: "job_1", format: "pdf" })
    expect(id).toBe("job_1")
    expect(bull.add).toHaveBeenCalledTimes(1)
    const [, data, opts] = bull.add.mock.calls[0]!
    expect(data).toEqual({ exportJobId: "job_1", format: "pdf" })
    expect(opts).toMatchObject({
      jobId: "job_1",
      attempts: 3,
      backoff: { type: "exponential", delay: expect.any(Number) },
      removeOnComplete: { age: expect.any(Number) },
      removeOnFail: { age: expect.any(Number) },
    })
  })
})

describe("getQueueJobInfo", () => {
  it("returns null for a missing job", async () => {
    bull.getJob.mockResolvedValueOnce(undefined)
    expect(await getQueueJobInfo("nope")).toBeNull()
  })

  it("snapshots state, numeric progress, reason and result", async () => {
    bull.getJob.mockResolvedValueOnce({
      getState: async () => "active",
      progress: 70,
      failedReason: "",
      returnvalue: null,
    })
    expect(await getQueueJobInfo("j")).toEqual({ state: "active", progress: 70, failedReason: undefined, result: null })

    bull.getJob.mockResolvedValueOnce({
      getState: async () => "completed",
      progress: { weird: true },
      failedReason: undefined,
      returnvalue: { url: "u", filename: "f.pdf" },
    })
    expect(await getQueueJobInfo("j")).toEqual({
      state: "completed",
      progress: 0,
      failedReason: undefined,
      result: { url: "u", filename: "f.pdf" },
    })
  })
})
