import { z } from "zod"
import { TRPCError } from "@trpc/server"
import type { PermissionSet } from "@frame/validators"
import type { PlanTier, PrismaClientType } from "@frame/db"
import { router, authedProcedure, projectProcedure, requirePermission } from "../trpc.js"
import { breakdownScript, type BreakdownResult } from "../services/breakdown.js"
import { aiBreakdownScript, breakdownResultSchema, isAiBreakdownConfigured } from "../services/breakdownAi.js"
import { PLAN_LIMITS, type PlanConfig } from "../config/plans.js"

const modeSchema = z.enum(["rules", "ai"]).default("rules")

// Upper bound on a client-echoed AI result (the generic schema allows far
// more) — keeps a single apply call from creating thousands of rows.
export const MAX_APPLY_SCENES = 300
export const MAX_APPLY_CHARACTERS = 300
const appliedResultSchema = breakdownResultSchema.refine(
  (r) => r.scenes.length <= MAX_APPLY_SCENES && r.characters.length <= MAX_APPLY_CHARACTERS,
  { message: "BREAKDOWN_RESULT_TOO_LARGE" },
)

// Plan gate for the LLM breakdown (§2.13 pattern — the API is the real gate).
// Follows the PROJECT OWNER's plan (ctx.projectLimits).
function assertAiAllowed(limits: PlanConfig) {
  if (!limits.aiBreakdown) {
    throw new TRPCError({ code: "FORBIDDEN", message: "PLAN_LIMIT_EXCEEDED:ai_breakdown" })
  }
}

function assertCan(permissions: PermissionSet, key: keyof PermissionSet) {
  if (!permissions.isAdmin && !permissions[key]) {
    throw new TRPCError({ code: "FORBIDDEN", message: `MISSING_PERMISSION:${key}` })
  }
}

function rt(text: string) {
  return { type: "doc", content: [{ type: "paragraph", content: text ? [{ type: "text", text }] : [] }] }
}

/** Next free scene number in an act: max numeric number + 1, skipping taken values. */
export function makeSceneNumberer(existingNumbers: string[]) {
  const taken = new Set(existingNumbers.map((n) => n.toUpperCase()))
  let next = existingNumbers.reduce((max, n) => {
    const v = /^\d+$/.test(n) ? Number(n) : Number.parseInt(n, 10)
    return Number.isFinite(v) && v > max ? v : max
  }, 0) + 1
  return () => {
    while (taken.has(String(next))) next += 1
    const value = String(next)
    taken.add(value)
    next += 1
    return value
  }
}

async function annotate(prisma: PrismaClientType, projectId: string, result: BreakdownResult) {
  // Flag which scenes / characters already exist so the UI can show "new" vs "existing"
  const [existingScenes, existingPersons] = await Promise.all([
    prisma.scene.findMany({ where: { projectId }, select: { title: true, number: true } }),
    prisma.person.findMany({ where: { projectId }, select: { name: true } }),
  ])
  const sceneTitles = new Set(existingScenes.map((s) => s.title.toLowerCase()))
  const personNames = new Set(existingPersons.map((p) => p.name.toLowerCase()))
  return {
    scenes: result.scenes.map((s) => ({ ...s, exists: sceneTitles.has(s.location.toLowerCase()) })),
    characters: result.characters.map((name) => ({ name, exists: personNames.has(name.toLowerCase()) })),
  }
}

export const breakdownRouter = router({
  // Whether the AI breakdown can be offered: server configured
  // (ANTHROPIC_API_KEY) AND the plan includes it. With a projectId the
  // project owner's plan decides (that's what the API enforces).
  capabilities: authedProcedure
    .input(z.object({ projectId: z.string() }).optional())
    .query(async ({ ctx, input }) => {
      const aiConfigured = isAiBreakdownConfigured()
      let limits = ctx.limits
      if (input?.projectId) {
        const membership = await ctx.prisma.projectMember.findUnique({
          where: { projectId_userId: { projectId: input.projectId, userId: ctx.dbUser.id } },
          select: { project: { select: { owner: { select: { plan: true } } } } },
        })
        if (!membership) throw new TRPCError({ code: "FORBIDDEN", message: "NOT_A_MEMBER" })
        limits = PLAN_LIMITS[membership.project.owner.plan as PlanTier]
      }
      const aiPlanAllowed = limits.aiBreakdown
      return { ai: aiConfigured && aiPlanAllowed, aiConfigured, aiPlanAllowed }
    }),

  // Rule-based preview: parse the project's script into draft scenes — no writes (§1.10).
  preview: projectProcedure.input(z.object({ mode: z.literal("rules").default("rules") })).query(async ({ ctx, input }) => {
    const script = await ctx.prisma.script.findUnique({ where: { projectId: input.projectId } })
    const result: BreakdownResult = script ? breakdownScript(script.content) : { scenes: [], characters: [] }
    return {
      mode: "rules" as const,
      source: "rules" as const,
      fallbackReason: undefined as string | undefined,
      result,
      ...(await annotate(ctx.prisma, input.projectId, result)),
    }
  }),

  // AI preview — a MUTATION (slow, billed LLM call): never cached/refetched
  // as a query and never held inside an httpBatchLink GET batch.
  // Falls back to the rule-based parser on any LLM error.
  previewAi: requirePermission("canEditShotlist").mutation(async ({ ctx, input }) => {
    assertAiAllowed(ctx.projectLimits)
    const script = await ctx.prisma.script.findUnique({ where: { projectId: input.projectId } })
    let result: BreakdownResult = { scenes: [], characters: [] }
    let source: "rules" | "ai" = "rules"
    let fallbackReason: string | undefined
    if (script) {
      const outcome = await aiBreakdownScript(script.content)
      result = outcome.result
      source = outcome.source
      fallbackReason = outcome.fallbackReason
    }
    return {
      mode: "ai" as const,
      source,
      fallbackReason,
      // Raw result — the client echoes it back to applyBreakdown in AI mode so
      // what gets applied is exactly what the user reviewed (no second LLM call).
      result,
      ...(await annotate(ctx.prisma, input.projectId, result)),
    }
  }),

  // Creates scenes (needs canEditShotlist) and, optionally, character
  // Persons (also needs canEditPeople). All writes are one transaction.
  applyBreakdown: requirePermission("canEditShotlist")
    .input(
      z.object({
        projectId: z.string(),
        createScenes: z.boolean().default(true),
        createCharacters: z.boolean().default(true),
        mode: modeSchema,
        // AI mode: the reviewed preview result. Omitted → the AI breakdown is re-run.
        result: appliedResultSchema.optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      if (input.mode === "ai") assertAiAllowed(ctx.projectLimits)
      if (input.createCharacters) assertCan(ctx.permissions, "canEditPeople")
      const script = await ctx.prisma.script.findUnique({ where: { projectId: input.projectId } })
      if (!script) return { scenesCreated: 0, charactersCreated: 0 }
      // The (slow) LLM call happens before — never inside — the transaction
      const parsed: BreakdownResult =
        input.mode === "ai"
          ? input.result ?? (await aiBreakdownScript(script.content)).result
          : breakdownScript(script.content)
      const scenes = parsed.scenes.slice(0, MAX_APPLY_SCENES)
      const characters = parsed.characters.slice(0, MAX_APPLY_CHARACTERS)

      return ctx.prisma.$transaction(
        async (tx) => {
          let scenesCreated = 0
          let charactersCreated = 0

          if (input.createScenes && scenes.length) {
            // Land new scenes under an act (reuse first act or create "Act 1")
            let act = await tx.act.findFirst({
              where: { projectId: input.projectId },
              orderBy: { order: "asc" },
            })
            if (!act) {
              act = await tx.act.create({
                data: { projectId: input.projectId, number: 1, title: "Act 1", order: 0 },
              })
            }
            const existing = await tx.scene.findMany({
              where: { projectId: input.projectId },
              select: { title: true, number: true, actId: true, order: true },
            })
            const existingTitles = new Set(existing.map((s) => s.title.toLowerCase()))
            const inAct = existing.filter((s) => s.actId === act.id)
            // Scene numbers are unique per act (@@unique([actId, number]))
            const nextNumber = makeSceneNumberer(inAct.map((s) => s.number))
            let maxOrder = inAct.reduce((m, s) => Math.max(m, s.order), -1)

            for (const s of scenes) {
              const title = s.location || s.heading
              if (existingTitles.has(title.toLowerCase())) continue
              maxOrder += 1
              await tx.scene.create({
                data: {
                  actId: act.id,
                  projectId: input.projectId,
                  number: nextNumber(),
                  title,
                  synopsis: s.action ? rt(s.action) : undefined,
                  daylight: s.daylight as never,
                  order: maxOrder,
                },
              })
              existingTitles.add(title.toLowerCase())
              scenesCreated += 1
            }
          }

          if (input.createCharacters && characters.length) {
            const existingPersons = await tx.person.findMany({
              where: { projectId: input.projectId },
              select: { name: true },
            })
            const names = new Set(existingPersons.map((p) => p.name.toLowerCase()))
            for (const raw of characters) {
              // Screenplay names are UPPERCASE — title-case them for the roster
              const name = raw.replace(/\b\w+/g, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
              if (names.has(name.toLowerCase())) continue
              await tx.person.create({
                data: {
                  projectId: input.projectId,
                  name,
                  department: "TALENT",
                  role: "Character",
                  type: "TALENT",
                  talent: { create: { characterName: name } },
                },
              })
              names.add(name.toLowerCase())
              charactersCreated += 1
            }
          }

          return { scenesCreated, charactersCreated }
        },
        { timeout: 30_000 },
      )
    }),
})
