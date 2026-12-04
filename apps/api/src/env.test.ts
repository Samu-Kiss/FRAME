import { describe, it, expect, vi, afterEach } from "vitest"

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

async function load() {
  return (await import("./env.js")).env
}

describe("env", () => {
  it("defaults match local dev (API 4001, web 4000)", async () => {
    vi.stubEnv("NODE_ENV", "development")
    vi.stubEnv("PORT", "")
    vi.stubEnv("WEB_ORIGIN", "")
    const env = await load()
    expect(env.PORT).toBe(4001)
    expect(env.WEB_ORIGIN).toBe("http://localhost:4000")
    expect(env.TRUST_PROXY_HOPS).toBe(0)
    expect(env.TRUST_PROXY).toBe("none")
  })

  it("allows localhost CORS origins only outside production", async () => {
    vi.stubEnv("NODE_ENV", "development")
    vi.stubEnv("WEB_ORIGIN", "https://app.example.com")
    expect(await load().then((e) => e.CORS_ORIGINS)).toContain("http://localhost:4000")
    vi.resetModules()
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("WEB_ORIGIN", "https://app.example.com, https://preview.example.com/")
    const prod = await load()
    expect(prod.CORS_ORIGINS).toEqual(["https://app.example.com", "https://preview.example.com"])
    expect(prod.WEB_ORIGIN).toBe("https://app.example.com")
  })

  it("requires WEB_ORIGIN in production", async () => {
    vi.stubEnv("NODE_ENV", "production")
    vi.stubEnv("WEB_ORIGIN", "")
    await expect(load()).rejects.toThrow(/WEB_ORIGIN/)
  })

  it("fails fast on malformed numbers and booleans", async () => {
    vi.stubEnv("PORT", "abc")
    await expect(load()).rejects.toThrow(/PORT/)
    vi.resetModules()
    vi.unstubAllEnvs()
    vi.stubEnv("TRUST_PROXY_HOPS", "-1")
    await expect(load()).rejects.toThrow(/TRUST_PROXY_HOPS/)
    vi.resetModules()
    vi.unstubAllEnvs()
    vi.stubEnv("RATE_LIMIT_ENABLED", "maybe")
    await expect(load()).rejects.toThrow(/RATE_LIMIT_ENABLED/)
    vi.resetModules()
    vi.unstubAllEnvs()
    vi.stubEnv("ANTHROPIC_TIMEOUT_MS", "soon")
    await expect(load()).rejects.toThrow(/ANTHROPIC_TIMEOUT_MS/)
    vi.resetModules()
    vi.unstubAllEnvs()
    vi.stubEnv("TRUST_PROXY", "cloudflare")
    await expect(load()).rejects.toThrow(/TRUST_PROXY/)
  })

  it("parses TRUST_PROXY settings and EXPORT_WORKER_INLINE", async () => {
    vi.stubEnv("TRUST_PROXY_HOPS", "1")
    vi.stubEnv("TRUST_PROXY", "fly")
    vi.stubEnv("EXPORT_WORKER_INLINE", "false")
    const env = await load()
    expect(env.TRUST_PROXY_HOPS).toBe(1)
    expect(env.TRUST_PROXY).toBe("fly")
    expect(env.EXPORT_WORKER_INLINE).toBe(false)
  })
})
