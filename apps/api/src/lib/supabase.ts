import { createClient } from "@supabase/supabase-js"
import { env } from "../env.js"
import { TokenCache, cachedVerifier } from "./authCache.js"

// Service-role client — lives ONLY in the API (§2.11). Bypasses RLS.
export const supabaseAdmin = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
})

export interface AuthUser {
  id: string
  email: string
  name: string
}

/** Verifies a token against Supabase GoTrue (one network round-trip). */
async function verifyWithGoTrue(token: string): Promise<AuthUser | null> {
  const { data, error } = await supabaseAdmin.auth.getUser(token)
  if (error || !data.user) return null
  const u = data.user
  return {
    id: u.id,
    email: u.email ?? "",
    name: (u.user_metadata?.name as string | undefined) ?? u.email?.split("@")[0] ?? "User",
  }
}

// Verified tokens are cached briefly (AUTH_CACHE_TTL_MS, default 60 s) so
// batches and polling don't hit GoTrue per request. See lib/authCache.ts.
const tokenCache = new TokenCache<AuthUser>({ ttlMs: env.AUTH_CACHE_TTL_MS })

export const verifyToken: (token: string | undefined) => Promise<AuthUser | null> = cachedVerifier(
  verifyWithGoTrue,
  tokenCache,
)
