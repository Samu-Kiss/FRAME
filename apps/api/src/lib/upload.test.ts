import { describe, it, expect, vi } from "vitest"
import {
  checkStorageQuota, findMembership, parseUploadScope, safePathSegment, sniffImageType, MAX_UPLOAD_BYTES,
} from "./upload.js"

const bytes = (...b: (number | string)[]) =>
  new Uint8Array(b.flatMap((x) => (typeof x === "string" ? [...x].map((ch) => ch.charCodeAt(0)) : [x])))

describe("sniffImageType", () => {
  it("detects allowed raster formats from magic bytes", () => {
    expect(sniffImageType(bytes(0x89, "PNG", 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0))).toBe("image/png")
    expect(sniffImageType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg")
    expect(sniffImageType(bytes("GIF89a"))).toBe("image/gif")
    expect(sniffImageType(bytes("GIF87a"))).toBe("image/gif")
    expect(sniffImageType(bytes("RIFF", 0, 0, 0, 0, "WEBP"))).toBe("image/webp")
  })

  it("rejects SVG, HTML and truncated/unknown content", () => {
    expect(sniffImageType(bytes("<svg xmlns="))).toBeNull()
    expect(sniffImageType(bytes("<!DOCTYPE ht"))).toBeNull()
    expect(sniffImageType(bytes("RIFF", 0, 0, 0, 0, "WAVE"))).toBeNull()
    expect(sniffImageType(bytes(0x89, "PN"))).toBeNull()
    expect(sniffImageType(new Uint8Array())).toBeNull()
  })
})

describe("parseUploadScope", () => {
  it("allows known scopes and defaults to moodboard", () => {
    expect(parseUploadScope("moodboard")).toBe("moodboard")
    expect(parseUploadScope("references")).toBe("references")
    expect(parseUploadScope(null)).toBe("moodboard")
  })
  it("rejects anything else", () => {
    expect(parseUploadScope("../exports")).toBeNull()
    expect(parseUploadScope("Moodboard")).toBeNull()
    expect(parseUploadScope({})).toBeNull()
  })
})

describe("safePathSegment", () => {
  it("strips separators and traversal", () => {
    expect(safePathSegment("../../etc/passwd")).toBe("etc_passwd")
    expect(safePathSegment("..")).toBe("file")
    expect(safePathSegment("slate-1A/../x.png")).toBe("slate-1A_._x.png")
    expect(safePathSegment("a\\b c.png")).toBe("a_b_c.png")
    expect(safePathSegment("")).toBe("file")
    expect(safePathSegment("x".repeat(200) + ".png").length).toBe(80)
    expect(safePathSegment("x".repeat(200) + ".png").endsWith(".png")).toBe(true)
  })
  it("never yields a segment containing / or ..", () => {
    for (const s of ["a/b", "../", "....", "a..b", "%2e%2e/"]) {
      const out = safePathSegment(s)
      expect(out).not.toContain("/")
      expect(out).not.toContain("..")
    }
  })
})

describe("checkStorageQuota", () => {
  const MB = 1024 * 1024
  function db(plan: string, usedBytes: number | null) {
    return {
      project: { findUnique: vi.fn(async () => ({ ownerId: "owner-1", owner: { plan } })) },
      asset: { aggregate: vi.fn(async () => ({ _sum: { size: usedBytes } })) },
    }
  }

  it("sums assets across the owner's projects against the owner's plan", async () => {
    const d = db("FREE", 499 * MB)
    expect((await checkStorageQuota(d, "p1", MB)).allowed).toBe(true)
    expect((await checkStorageQuota(d, "p1", MB + 1)).allowed).toBe(false)
    expect(d.asset.aggregate).toHaveBeenCalledWith({ where: { project: { ownerId: "owner-1" } }, _sum: { size: true } })
  })

  it("uses the plan's larger quota for PRO owners and handles empty sums", async () => {
    expect((await checkStorageQuota(db("PRO", 600 * MB), "p1", MAX_UPLOAD_BYTES)).allowed).toBe(true)
    expect((await checkStorageQuota(db("FREE", null), "p1", MB)).usedBytes).toBe(0)
  })

  it("denies unknown projects", async () => {
    const d = { project: { findUnique: vi.fn(async () => null) }, asset: { aggregate: vi.fn() } }
    expect((await checkStorageQuota(d, "nope", 1)).allowed).toBe(false)
  })
})

describe("findMembership", () => {
  it("looks up by the (projectId, userId) compound key", async () => {
    const findUnique = vi.fn(async () => ({ id: "m1" }))
    expect(await findMembership({ projectMember: { findUnique } }, "p1", "u1")).toEqual({ id: "m1" })
    expect(findUnique).toHaveBeenCalledWith({ where: { projectId_userId: { projectId: "p1", userId: "u1" } } })
  })
})
