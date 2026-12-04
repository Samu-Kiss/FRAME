import { initTRPC, TRPCError } from "@trpc/server"
import superjson from "superjson"
import { z } from "zod"
import { requestContext, type PlanTier } from "@frame/db"
import { permissionSetSchema, type PermissionSet } from "@frame/validators"
import type { Context } from "./context.js"
import { PLAN_LIMITS, type PlanConfig } from "./config/plans.js"
import { RATE_LIMITED, rateLimitKey } from "./lib/rateLimit.js"
import { EXPENSIVE_PROCEDURES, expensiveLimiter } from "./lib/limiters.js"
import { DomainError, toTRPCError } from "./services/errors.js"
import { env } from "./env.js"

const t = initTRPC.context<Context>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        stack: process.env.NODE_ENV === "development" ? error.stack : undefined,
      },
    }
  },
})

export const router = t.router

// ── 0. Rate limiting (expensive procedures) ───────────────────
// General traffic is limited per HTTP request in server.ts. Expensive
// procedures get a stricter per-procedure bucket here, so in a batched
// request only the over-limit call fails (429 / TOO_MANY_REQUESTS) and
// the rest of the batch still succeeds.
export class RateLimitedError extends Error {
  constructor(readonly retryAfterSec: number) {
    super(RATE_LIMITED)
    this.name = "RateLimitedError"
  }
}

// Services throw transport-agnostic DomainErrors; map them to the right tRPC
// code (NOT_FOUND / BAD_REQUEST…) for every procedure instead of a 500.
const domainErrors = t.middleware(async ({ next }) => {
  const result = await next()
  if (!result.ok && result.error.cause instanceof DomainError) throw toTRPCError(result.error.cause)
  return result
})

const baseProcedure = t.procedure.use(domainErrors).use(({ ctx, path, next }) => {
  if (!env.RATE_LIMIT_ENABLED || !EXPENSIVE_PROCEDURES.has(path)) return next()
  const key = `${rateLimitKey(ctx.user?.id, ctx.ip)}:${path}`
  const result = expensiveLimiter.consume(key)
  if (!result.allowed) {
    throw new TRPCError({
      code: "TOO_MANY_REQUESTS",
      message: RATE_LIMITED,
      cause: new RateLimitedError(result.retryAfterSec),
    })
  }
  return next()
})

export const publicProcedure = baseProcedure

// ── 1. Auth (§2.5) ─────────────────────────────────────────────
// Verifies the Supabase JWT, lazily mirrors the user into our User
// table, loads the plan, and scopes the changelog request context.
export const authedProcedure = baseProcedure.use(async ({ ctx, next }) => {
  const authUser = ctx.user
  if (!authUser) throw new TRPCError({ code: "UNAUTHORIZED" })

  const dbUser = await ctx.prisma.user.upsert({
    where: { id: authUser.id },
    update: {},
    create: { id: authUser.id, email: authUser.email, name: authUser.name },
  })

  const limits: PlanConfig = PLAN_LIMITS[dbUser.plan as PlanTier]

  return requestContext.run({ userId: dbUser.id }, () =>
    next({ ctx: { ...ctx, user: authUser, dbUser, plan: dbUser.plan as PlanTier, limits } })
  )
})

// ── 2. Project membership + permissions (§2.5) ────────────────
export const projectProcedure = authedProcedure
  .input(z.object({ projectId: z.string() }))
  .use(async ({ ctx, input, next }) => {
    const membership = await ctx.prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: input.projectId, userId: ctx.dbUser.id } },
      include: { project: { select: { ownerId: true, owner: { select: { plan: true } } } } },
    })
    if (!membership) throw new TRPCError({ code: "FORBIDDEN", message: "NOT_A_MEMBER" })

    // Project-scoped limits (collaborators, granular permissions, exports,
    // AI breakdown, slate) follow the PROJECT OWNER's plan — a FREE
    // collaborator on a TEAM project gets TEAM features there, and a PRO
    // member can't unlock PRO features on a FREE owner's project.
    // `ctx.limits` stays the caller's plan for account-level limits.
    const projectPlan = (membership.project?.owner?.plan ?? ctx.plan) as PlanTier
    const projectLimits: PlanConfig = PLAN_LIMITS[projectPlan]
    const projectOwnerId: string | undefined = membership.project?.ownerId

    const parsed = permissionSetSchema.safeParse(membership.permissions)
    const permissions: PermissionSet = parsed.success
      ? parsed.data
      : // legacy/malformed rows degrade to read-only
        {
          canEditScript: false, canEditShotlist: false, canEditCameraData: false,
          canEditSchedule: false, canEditPeople: false, canEditLocations: false,
          canEditStyling: false, canEditProps: false, canExport: false,
          canManageMembers: false, isAdmin: membership.isAdmin,
        }
    if (membership.isAdmin) permissions.isAdmin = true

    return next({ ctx: { ...ctx, membership, permissions, projectPlan, projectLimits, projectOwnerId } })
  })

// ── 3. Specific permission guards (§2.5) ───────────────────────
export function requirePermission(key: keyof PermissionSet) {
  return projectProcedure.use(({ ctx, next }) => {
    if (!ctx.permissions.isAdmin && !ctx.permissions[key]) {
      throw new TRPCError({ code: "FORBIDDEN", message: `MISSING_PERMISSION:${key}` })
    }
    return next()
  })
}

export const adminProcedure = projectProcedure.use(({ ctx, next }) => {
  if (!ctx.permissions.isAdmin) {
    throw new TRPCError({ code: "FORBIDDEN", message: "MISSING_PERMISSION:isAdmin" })
  }
  return next()
})
