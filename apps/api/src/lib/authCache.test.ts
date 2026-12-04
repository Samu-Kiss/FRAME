import { describe, it, expect, vi } from "vitest"
import { TokenCache, cachedVerifier, jwtExpiryMs, tokenHash } from "./authCache.js"

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url")
const jwt = (payload: object) => `${b64({ alg: "HS256" })}.${b64(payload)}.sig`

function clock(start = 1_000_000) {
  let t = start
  return { now: () => t, advance: (ms: number) => (t += ms) }
}

describe("TokenCache", () => {
  it("returns cached values until the TTL elapses", () => {
    const c = clock()
    const cache = new TokenCache<string>({ ttlMs: 60_000, now: c.now })
    cache.set("tok", "user-1")
    expect(cache.get("tok")).toBe("user-1")
    c.advance(59_999)
    expect(cache.get("tok")).toBe("user-1")
    c.advance(1)
    expect(cache.get("tok")).toBeUndefined()
  })

  it("never outlives the JWT exp claim", () => {
    const c = clock(1_000_000)
    const cache = new TokenCache<string>({ ttlMs: 60_000, now: c.now })
    const token = jwt({ exp: (1_000_000 + 10_000) / 1000 })
    cache.set(token, "u")
    c.advance(10_000)
    expect(cache.get(token)).toBeUndefined()
    // already-expired tokens are not cached at all
    cache.set(jwt({ exp: 1 }), "u")
    expect(cache.size).toBe(0)
  })

  it("evicts the oldest entries beyond maxEntries", () => {
    const cache = new TokenCache<number>({ ttlMs: 60_000, maxEntries: 2 })
    cache.set("a", 1)
    cache.set("b", 2)
    cache.set("c", 3)
    expect(cache.size).toBe(2)
    expect(cache.get("a")).toBeUndefined()
    expect(cache.get("c")).toBe(3)
  })

  it("is disabled with ttlMs = 0", () => {
    const cache = new TokenCache<number>({ ttlMs: 0 })
    cache.set("a", 1)
    expect(cache.get("a")).toBeUndefined()
  })

  it("hashes tokens and decodes exp defensively", () => {
    expect(tokenHash("abc")).not.toContain("abc")
    expect(jwtExpiryMs(jwt({ exp: 2 }))).toBe(2000)
    expect(jwtExpiryMs("not-a-jwt")).toBeUndefined()
    expect(jwtExpiryMs("a.!!!.c")).toBeUndefined()
  })
})

describe("cachedVerifier", () => {
  it("calls the verifier once per token within the TTL", async () => {
    const verify = vi.fn(async (t: string) => (t === "good" ? { id: "u1" } : null))
    const v = cachedVerifier(verify, new TokenCache({ ttlMs: 60_000 }))
    expect(await v("good")).toEqual({ id: "u1" })
    expect(await v("good")).toEqual({ id: "u1" })
    expect(verify).toHaveBeenCalledTimes(1)
  })

  it("does not cache failures and short-circuits missing tokens", async () => {
    const verify = vi.fn(async () => null)
    const v = cachedVerifier(verify, new TokenCache({ ttlMs: 60_000 }))
    expect(await v("bad")).toBeNull()
    expect(await v("bad")).toBeNull()
    expect(verify).toHaveBeenCalledTimes(2)
    expect(await v(undefined)).toBeNull()
    expect(verify).toHaveBeenCalledTimes(2)
  })
})
