import { describe, it, expect, afterEach, vi } from "vitest"
import { Hono } from "hono"
import {
  RateLimiter,
  clientIp,
  rateLimit,
  rateLimitHeaders,
  rateLimitKey,
  trpcPaths,
  trpcRateLimitBody,
  trpcPayloadTooLargeBody,
} from "./rateLimit.js"

function makeLimiter(limit: number, windowMs = 60_000) {
  let now = 1_000_000
  const limiter = new RateLimiter({ limit, windowMs, sweepIntervalMs: 0, now: () => now })
  return { limiter, advance: (ms: number) => (now += ms), now: () => now }
}

describe("RateLimiter", () => {
  it("allows up to the limit, then denies", () => {
    const { limiter } = makeLimiter(3)
    expect(limiter.consume("a").remaining).toBe(2)
    expect(limiter.consume("a").remaining).toBe(1)
    const third = limiter.consume("a")
    expect(third.allowed).toBe(true)
    expect(third.remaining).toBe(0)
    const fourth = limiter.consume("a")
    expect(fourth.allowed).toBe(false)
    expect(fourth.remaining).toBe(0)
  })

  it("tracks keys independently", () => {
    const { limiter } = makeLimiter(1)
    expect(limiter.consume("a").allowed).toBe(true)
    expect(limiter.consume("a").allowed).toBe(false)
    expect(limiter.consume("b").allowed).toBe(true)
  })

  it("resets after the window elapses", () => {
    const { limiter, advance } = makeLimiter(2, 10_000)
    limiter.consume("a")
    limiter.consume("a")
    expect(limiter.consume("a").allowed).toBe(false)
    advance(9_999)
    expect(limiter.consume("a").allowed).toBe(false)
    advance(1)
    const fresh = limiter.consume("a")
    expect(fresh.allowed).toBe(true)
    expect(fresh.remaining).toBe(1)
  })

  it("reports retryAfterSec rounded up and at least 1", () => {
    const { limiter, advance } = makeLimiter(1, 60_000)
    limiter.consume("a")
    expect(limiter.consume("a").retryAfterSec).toBe(60)
    advance(59_500)
    expect(limiter.consume("a").retryAfterSec).toBe(1)
  })

  it("charges cost units and does not consume on denial", () => {
    const { limiter } = makeLimiter(10)
    expect(limiter.consume("a", 7).remaining).toBe(3)
    const denied = limiter.consume("a", 5)
    expect(denied.allowed).toBe(false)
    expect(denied.remaining).toBe(3)
    expect(limiter.consume("a", 3).allowed).toBe(true)
  })

  it("sweep evicts only expired windows", () => {
    const { limiter, advance } = makeLimiter(5, 1_000)
    limiter.consume("old")
    advance(600)
    limiter.consume("new")
    expect(limiter.size).toBe(2)
    advance(400) // "old" expires now; "new" has 600ms left
    expect(limiter.sweep()).toBe(1)
    expect(limiter.size).toBe(1)
    advance(599)
    expect(limiter.sweep()).toBe(0)
    advance(1)
    expect(limiter.sweep()).toBe(1)
    expect(limiter.size).toBe(0)
  })

  it("caps tracked keys at maxKeys", () => {
    const limiter = new RateLimiter({ limit: 5, windowMs: 60_000, maxKeys: 3, sweepIntervalMs: 0 })
    for (const k of ["a", "b", "c", "d", "e"]) limiter.consume(k)
    expect(limiter.size).toBe(3)
    limiter.dispose()
  })

  it("evicts stale buckets on its own timer", () => {
    vi.useFakeTimers()
    try {
      const limiter = new RateLimiter({ limit: 5, windowMs: 1_000 })
      limiter.consume("a")
      limiter.consume("b")
      expect(limiter.size).toBe(2)
      vi.advanceTimersByTime(2_000)
      expect(limiter.size).toBe(0)
      limiter.dispose()
    } finally {
      vi.useRealTimers()
    }
  })

  it("rejects invalid configuration", () => {
    expect(() => new RateLimiter({ limit: 0, windowMs: 1_000 })).toThrow()
    expect(() => new RateLimiter({ limit: 1, windowMs: 0 })).toThrow()
  })
})

describe("helpers", () => {
  it("clientIp ignores forwarding headers by default (hops = 0)", () => {
    const h = new Headers({ "x-forwarded-for": "6.6.6.6, 10.0.0.1", "x-real-ip": "7.7.7.7", "fly-client-ip": "8.8.8.8" })
    expect(clientIp(h, "127.0.0.1")).toBe("127.0.0.1")
    expect(clientIp(new Headers(), "127.0.0.1")).toBe("127.0.0.1")
    expect(clientIp(new Headers())).toBe("unknown")
  })

  it("clientIp takes the N-th X-Forwarded-For hop from the right", () => {
    // client spoofs "6.6.6.6"; the trusted proxy appends the real peer 203.0.113.7
    const h = new Headers({ "x-forwarded-for": "6.6.6.6 , 203.0.113.7" })
    expect(clientIp(h, "10.0.0.1", { hops: 1 })).toBe("203.0.113.7")
    const two = new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.7, 10.0.0.9" })
    expect(clientIp(two, "10.0.0.1", { hops: 2 })).toBe("203.0.113.7")
    // fewer entries than hops → left-most available
    expect(clientIp(new Headers({ "x-forwarded-for": "203.0.113.7" }), "10.0.0.1", { hops: 3 })).toBe("203.0.113.7")
    // no header → socket
    expect(clientIp(new Headers(), "10.0.0.1", { hops: 1 })).toBe("10.0.0.1")
  })

  it("clientIp trusts Fly-Client-IP only in fly mode", () => {
    const h = new Headers({ "fly-client-ip": "203.0.113.7", "x-forwarded-for": "6.6.6.6" })
    expect(clientIp(h, "10.0.0.1", { mode: "fly" })).toBe("203.0.113.7")
    expect(clientIp(h, "10.0.0.1", { mode: "none" })).toBe("10.0.0.1")
    expect(clientIp(new Headers(), "10.0.0.1", { mode: "fly" })).toBe("10.0.0.1")
  })

  it("rateLimitKey prefers the user id", () => {
    expect(rateLimitKey("u1", "1.2.3.4")).toBe("user:u1")
    expect(rateLimitKey(null, "1.2.3.4")).toBe("ip:1.2.3.4")
  })

  it("trpcPaths parses single and batched procedure paths", () => {
    expect(trpcPaths("/trpc/project.list")).toEqual(["project.list"])
    expect(trpcPaths("/trpc/project.list,tasks.list")).toEqual(["project.list", "tasks.list"])
    expect(trpcPaths("/trpc/a.b%2Cc.d")).toEqual(["a.b", "c.d"])
    expect(trpcPaths("/health")).toEqual([])
  })

  it("rateLimitHeaders includes Retry-After only when denied", () => {
    const base = { limit: 10, remaining: 4, resetAt: 31_000, retryAfterSec: 30 }
    expect(rateLimitHeaders({ ...base, allowed: true }, 1_000)).toEqual({
      "RateLimit-Limit": "10",
      "RateLimit-Remaining": "4",
      "RateLimit-Reset": "30",
    })
    expect(rateLimitHeaders({ ...base, allowed: false }, 1_000)["Retry-After"]).toBe("30")
  })

  it("trpcRateLimitBody mirrors the batch shape", () => {
    const batched = trpcRateLimitBody(["a.b", "c.d"], true) as Array<{ error: { json: { message: string; data: { httpStatus: number } } } }>
    expect(batched).toHaveLength(2)
    expect(batched[0]!.error.json.message).toBe("RATE_LIMITED")
    expect(batched[1]!.error.json.data.httpStatus).toBe(429)
    const single = trpcRateLimitBody(["a.b"], false) as { error: { json: { code: number } } }
    expect(single.error.json.code).toBe(-32029)
  })

  it("trpcPayloadTooLargeBody is a tRPC-shaped 413", () => {
    const single = trpcPayloadTooLargeBody(["script.update"], false) as {
      error: { json: { message: string; code: number; data: { code: string; httpStatus: number; path: string } } }
    }
    expect(single.error.json).toEqual({
      message: "PAYLOAD_TOO_LARGE",
      code: -32413,
      data: { code: "PAYLOAD_TOO_LARGE", httpStatus: 413, path: "script.update" },
    })
  })
})

describe("rateLimit middleware", () => {
  const limiters: RateLimiter[] = []
  afterEach(() => limiters.splice(0).forEach((l) => l.dispose()))

  function app(limit: number, enabled = true) {
    const limiter = new RateLimiter({ limit, windowMs: 60_000, sweepIntervalMs: 0 })
    limiters.push(limiter)
    const a = new Hono()
    a.use(
      "*",
      rateLimit({ limiter, enabled, key: (c) => clientIp(c.req.raw.headers, undefined, { hops: 1 }) })
    )
    a.get("/", (c) => c.text("ok"))
    return a
  }

  it("sets RateLimit headers on allowed responses", async () => {
    const res = await app(2).request("/", { headers: { "x-forwarded-for": "1.1.1.1" } })
    expect(res.status).toBe(200)
    expect(res.headers.get("RateLimit-Limit")).toBe("2")
    expect(res.headers.get("RateLimit-Remaining")).toBe("1")
    expect(res.headers.get("Retry-After")).toBeNull()
  })

  it("returns 429 with Retry-After once the limit is hit", async () => {
    const a = app(1)
    const headers = { "x-forwarded-for": "1.1.1.1" }
    expect((await a.request("/", { headers })).status).toBe(200)
    const res = await a.request("/", { headers })
    expect(res.status).toBe(429)
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0)
    expect(res.headers.get("RateLimit-Remaining")).toBe("0")
    expect(await res.json()).toEqual({ error: "RATE_LIMITED" })
    // A different client is unaffected.
    expect((await a.request("/", { headers: { "x-forwarded-for": "2.2.2.2" } })).status).toBe(200)
  })

  it("is a no-op when disabled", async () => {
    const a = app(1, false)
    for (let i = 0; i < 5; i++) expect((await a.request("/")).status).toBe(200)
  })
})
