import { createHash } from "node:crypto"

// Small in-memory TTL cache for verified access tokens, so tRPC batches and
// polling don't call Supabase GoTrue (auth.getUser) on every request.
//
// - Keys are SHA-256 hashes of the token; raw tokens are never stored.
// - An entry never outlives the token's own `exp` claim (decoded, not
//   verified — it can only shorten the TTL, never extend trust).
// - Only successful verifications are cached; a revoked token can remain
//   accepted for at most `ttlMs` (default 60 s).
// - Bounded: the oldest entries are evicted beyond `maxEntries`.

export interface TokenCacheOptions {
  ttlMs: number
  maxEntries?: number
  now?: () => number
}

interface Entry<T> {
  value: T
  expiresAt: number
}

export function tokenHash(token: string): string {
  return createHash("sha256").update(token).digest("base64url")
}

/** `exp` (epoch ms) from a JWT payload, without verifying it. */
export function jwtExpiryMs(token: string): number | undefined {
  const payload = token.split(".")[1]
  if (!payload) return undefined
  try {
    const exp = (JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown }).exp
    return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : undefined
  } catch {
    return undefined
  }
}

export class TokenCache<T> {
  private readonly ttlMs: number
  private readonly maxEntries: number
  private readonly now: () => number
  private readonly entries = new Map<string, Entry<T>>()

  constructor(opts: TokenCacheOptions) {
    this.ttlMs = opts.ttlMs
    this.maxEntries = opts.maxEntries ?? 10_000
    this.now = opts.now ?? Date.now
  }

  get(token: string): T | undefined {
    if (this.ttlMs <= 0) return undefined
    const key = tokenHash(token)
    const entry = this.entries.get(key)
    if (!entry) return undefined
    if (entry.expiresAt <= this.now()) {
      this.entries.delete(key)
      return undefined
    }
    return entry.value
  }

  set(token: string, value: T): void {
    if (this.ttlMs <= 0) return
    const now = this.now()
    const expiresAt = Math.min(now + this.ttlMs, jwtExpiryMs(token) ?? Infinity)
    if (expiresAt <= now) return
    const key = tokenHash(token)
    this.entries.delete(key) // re-insert → newest in iteration order
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    this.entries.set(key, { value, expiresAt })
  }

  get size(): number {
    return this.entries.size
  }

  clear(): void {
    this.entries.clear()
  }
}

/**
 * Wraps a token verifier with the cache. `null` (invalid token or GoTrue
 * error) is never cached, so transient outages don't stick.
 */
export function cachedVerifier<T>(
  verify: (token: string) => Promise<T | null>,
  cache: TokenCache<T>,
): (token: string | undefined) => Promise<T | null> {
  return async (token) => {
    if (!token) return null
    const hit = cache.get(token)
    if (hit !== undefined) return hit
    const value = await verify(token)
    if (value !== null) cache.set(token, value)
    return value
  }
}
