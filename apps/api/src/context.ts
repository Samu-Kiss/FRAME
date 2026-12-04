import { prisma } from "@frame/db"
import { verifyToken, type AuthUser } from "./lib/supabase.js"
import { clientIp } from "./lib/rateLimit.js"

// Type alias (not interface) so it satisfies @hono/trpc-server's
// Record<string, unknown> context constraint.
export type Context = {
  user: AuthUser | null
  prisma: typeof prisma
  /** Client IP (rate-limit key fallback for anonymous calls). */
  ip: string
}

export interface ResolvedRequest {
  /** Already-verified user (server.ts resolves it once per request). */
  user?: AuthUser | null
  ip?: string
}

export function bearerToken(req: Request): string | undefined {
  const header = req.headers.get("authorization") ?? undefined
  return header?.startsWith("Bearer ") ? header.slice(7) : undefined
}

export async function createContext(req: Request, resolved: ResolvedRequest = {}): Promise<Context> {
  const user = resolved.user !== undefined ? resolved.user : await verifyToken(bearerToken(req))
  return { user, prisma, ip: resolved.ip ?? clientIp(req.headers) }
}
