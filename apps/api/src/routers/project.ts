import { TRPCError } from "@trpc/server"
import { z } from "zod"
import {
  projectCreateSchema, projectCreateFromTemplateSchema, projectUpdateSchema, memberAddSchema, memberUpdateSchema,
  FULL_PERMISSIONS, permissionSetSchema, type PermissionSet,
} from "@frame/validators"
import type { PrismaClientType, PlanTier } from "@frame/db"
import { PLAN_LIMITS } from "../config/plans.js"
import { router, authedProcedure, projectProcedure, adminProcedure, requirePermission } from "../trpc.js"
import { cloneProject } from "../services/cloneProject.js"
import { withEntityLabels } from "../services/entityLabels.js"

// Non-Team plans don't get granular permissions (§2.13): members are
// either admins or standard collaborators (edit everything, no admin).
const STANDARD_COLLABORATOR: PermissionSet = {
  ...FULL_PERMISSIONS,
  canManageMembers: false,
  isAdmin: false,
}

// The global demo template is the demo_template project owned by the seed's
// demo user (packages/db/prisma/seed.ts). A user's copy of the demo is
// NOT a template (it's stored as "cloned_project"), and creationSource
// alone is never trusted to identify the demo.
export const DEMO_OWNER_EMAIL = "demo@frame.app"
const DEMO_WHERE = { creationSource: "demo_template", owner: { email: DEMO_OWNER_EMAIL } } as const

// Non-Team plans collapse to admin / standard collaborator.
function normalizePermissions(requested: PermissionSet, granular: boolean): PermissionSet {
  if (granular) return requested
  return requested.isAdmin ? FULL_PERMISSIONS : STANDARD_COLLABORATOR
}

function hasManagerFlags(raw: unknown): boolean {
  const parsed = permissionSetSchema.safeParse(raw)
  return parsed.success && (parsed.data.isAdmin || parsed.data.canManageMembers)
}

// Only an admin (the owner is always an admin) may grant isAdmin or
// canManageMembers — a plain member manager can't mint peers or admins.
function assertCanGrant(caller: PermissionSet, granted: PermissionSet) {
  if (caller.isAdmin) return
  if (granted.isAdmin || granted.canManageMembers) {
    throw new TRPCError({ code: "FORBIDDEN", message: "CANNOT_ESCALATE" })
  }
}

async function ownerOf(prisma: PrismaClientType, projectId: string): Promise<string | undefined> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { ownerId: true } })
  return project?.ownerId
}

export const projectRouter = router({
  list: authedProcedure.query(async ({ ctx }) => {
    const projects = await ctx.prisma.project.findMany({
      where: { members: { some: { userId: ctx.dbUser.id } } },
      orderBy: { updatedAt: "desc" },
      include: {
        _count: { select: { members: true, acts: true, persons: true, locations: true, productionDays: true } },
      },
    })
    const shotCounts = await ctx.prisma.shot.groupBy({
      by: ["projectId", "filmed"],
      where: { projectId: { in: projects.map((p) => p.id) } },
      _count: true,
    })
    return projects.map((p) => {
      const total = shotCounts.filter((s) => s.projectId === p.id).reduce((n, s) => n + s._count, 0)
      const filmed = shotCounts.find((s) => s.projectId === p.id && s.filmed)?._count ?? 0
      return { ...p, shotStats: { total, filmed } }
    })
  }),

  get: projectProcedure.query(async ({ ctx, input }) => {
    const project = await ctx.prisma.project.findUnique({
      where: { id: input.projectId },
      include: {
        members: { include: { user: { select: { id: true, email: true, name: true, avatarUrl: true } } } },
      },
    })
    if (!project) throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:project" })
    // Project-scoped feature gates follow the OWNER's plan (see trpc.ts) —
    // the UI mirrors them (PRO chips, upsells); the API stays the real gate.
    const planLimits = {
      exports: ctx.projectLimits.exports,
      advancedExports: ctx.projectLimits.advancedExports,
      slateGenerator: ctx.projectLimits.slateGenerator,
      aiBreakdown: ctx.projectLimits.aiBreakdown,
    }
    return { ...project, myPermissions: ctx.permissions, planLimits }
  }),

  dashboard: projectProcedure.query(async ({ ctx, input }) => {
    const [totalShots, filmedShots, pendingTasks, urgentTasks, scenes, recentChanges, nextDay] =
      await Promise.all([
        ctx.prisma.shot.count({ where: { projectId: input.projectId } }),
        ctx.prisma.shot.count({ where: { projectId: input.projectId, filmed: true } }),
        ctx.prisma.task.count({
          where: { projectId: input.projectId, status: { in: ["PENDING", "IN_PROGRESS", "BLOCKED"] } },
        }),
        ctx.prisma.task.count({
          where: { projectId: input.projectId, status: { not: "DONE" }, priority: "URGENT" },
        }),
        ctx.prisma.scene.count({ where: { projectId: input.projectId } }),
        ctx.prisma.changeEntry.findMany({
          where: { projectId: input.projectId },
          orderBy: { timestamp: "desc" },
          take: 15,
          include: { user: { select: { name: true } } },
        }),
        ctx.prisma.productionDay.findFirst({
          where: { projectId: input.projectId, date: { gte: new Date() } },
          orderBy: { date: "asc" },
        }),
      ])
    return {
      totalShots, filmedShots, pendingTasks, urgentTasks, scenes, nextDay,
      recentChanges: await withEntityLabels(ctx.prisma, input.projectId, recentChanges),
    }
  }),

  // Own non-archived projects (clonable) + the global demo template (§1.10)
  listTemplates: authedProcedure.query(async ({ ctx }) => {
    const [own, demo] = await Promise.all([
      ctx.prisma.project.findMany({
        where: { ownerId: ctx.dbUser.id, status: { not: "ARCHIVED" } },
        select: { id: true, title: true, type: true, _count: { select: { acts: true, persons: true } } },
        orderBy: { updatedAt: "desc" },
      }),
      // The seed re-creates the demo on each run — take the newest one
      ctx.prisma.project.findFirst({
        where: DEMO_WHERE,
        select: { id: true, title: true, type: true },
        orderBy: { createdAt: "desc" },
      }),
    ])
    return { own, demo }
  }),

  create: authedProcedure.input(projectCreateSchema).mutation(async ({ ctx, input }) => {
    const activeCount = await ctx.prisma.project.count({
      where: { ownerId: ctx.dbUser.id, status: { not: "ARCHIVED" } },
    })
    if (activeCount >= ctx.limits.maxActiveProjects) {
      throw new TRPCError({ code: "FORBIDDEN", message: "PLAN_LIMIT_EXCEEDED:active_projects" })
    }
    return ctx.prisma.project.create({
      data: {
        title: input.title,
        type: input.type,
        client: input.client,
        brand: input.brand,
        description: input.description as never,
        shootDates: input.shootDates as never,
        ownerId: ctx.dbUser.id,
        members: {
          create: {
            userId: ctx.dbUser.id,
            projectRole: "Owner",
            permissions: FULL_PERMISSIONS,
            isAdmin: true,
          },
        },
      },
    })
  }),

  createFromTemplate: authedProcedure
    .input(projectCreateFromTemplateSchema)
    .mutation(async ({ ctx, input }) => {
      const activeCount = await ctx.prisma.project.count({
        where: { ownerId: ctx.dbUser.id, status: { not: "ARCHIVED" } },
      })
      if (activeCount >= ctx.limits.maxActiveProjects) {
        throw new TRPCError({ code: "FORBIDDEN", message: "PLAN_LIMIT_EXCEEDED:active_projects" })
      }

      const source = await ctx.prisma.project.findUnique({
        where: { id: input.sourceProjectId },
        select: {
          id: true,
          ownerId: true,
          creationSource: true,
          owner: { select: { email: true } },
          members: { where: { userId: ctx.dbUser.id }, select: { id: true, isAdmin: true } },
        },
      })
      if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:project" })

      if (input.source === "clone") {
        // Cloning copies EVERYTHING (people, contacts, budget) — owner or
        // project admin only, not any member.
        const isOwner = source.ownerId === ctx.dbUser.id
        const isAdmin = source.members.some((m) => m.isAdmin)
        if (!isOwner && !isAdmin) {
          if (source.members.length === 0) throw new TRPCError({ code: "FORBIDDEN", message: "NOT_A_MEMBER" })
          throw new TRPCError({ code: "FORBIDDEN", message: "MISSING_PERMISSION:isAdmin" })
        }
      } else {
        // Demo: must be THE global demo (seed-owned), not any project whose
        // creationSource happens to say demo_template.
        const isDemo = source.creationSource === "demo_template" && source.owner?.email === DEMO_OWNER_EMAIL
        if (!isDemo) throw new TRPCError({ code: "BAD_REQUEST", message: "NOT_A_DEMO_TEMPLATE" })
      }

      // A user's copy (of the demo or of a project) is never itself a
      // template — always stored as "cloned_project".
      return cloneProject({
        sourceProjectId: input.sourceProjectId,
        ownerId: ctx.dbUser.id,
        ownerName: ctx.dbUser.name,
        newTitle: input.title,
        creationSource: "cloned_project",
      })
    }),

  update: adminProcedure.input(projectUpdateSchema).mutation(async ({ ctx, input }) => {
    // Un-archiving re-activates the project: it counts against the OWNER's
    // active-project cap (an account-level limit of the owner's plan).
    if (input.data.status && input.data.status !== "ARCHIVED") {
      const current = await ctx.prisma.project.findUnique({
        where: { id: input.projectId },
        select: { status: true, ownerId: true, owner: { select: { plan: true } } },
      })
      if (current?.status === "ARCHIVED") {
        const activeCount = await ctx.prisma.project.count({
          where: { ownerId: current.ownerId, status: { not: "ARCHIVED" } },
        })
        const ownerLimits = PLAN_LIMITS[current.owner.plan as PlanTier]
        if (activeCount >= ownerLimits.maxActiveProjects) {
          throw new TRPCError({ code: "FORBIDDEN", message: "PLAN_LIMIT_EXCEEDED:active_projects" })
        }
      }
    }
    return ctx.prisma.project.update({
      where: { id: input.projectId },
      data: {
        ...input.data,
        description: input.data.description as never,
        shootDates: input.data.shootDates as never,
      },
    })
  }),

  archive: adminProcedure.mutation(async ({ ctx, input }) => {
    return ctx.prisma.project.update({ where: { id: input.projectId }, data: { status: "ARCHIVED" } })
  }),

  delete: adminProcedure.mutation(async ({ ctx, input }) => {
    await ctx.prisma.project.delete({ where: { id: input.projectId } })
    return { ok: true }
  }),

  addMember: requirePermission("canManageMembers")
    .input(memberAddSchema)
    .mutation(async ({ ctx, input }) => {
      // Collaborator cap + granular permissions follow the project OWNER's plan
      const memberCount = await ctx.prisma.projectMember.count({ where: { projectId: input.projectId } })
      if (memberCount >= ctx.projectLimits.maxCollaborators) {
        throw new TRPCError({ code: "FORBIDDEN", message: "PLAN_LIMIT_EXCEEDED:collaborators" })
      }

      const permissions = normalizePermissions(input.permissions, ctx.projectLimits.granularPermissions)
      assertCanGrant(ctx.permissions, permissions)

      const user = await ctx.prisma.user.findUnique({ where: { email: input.email } })
      if (!user) throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:user" })

      return ctx.prisma.projectMember.create({
        data: {
          projectId: input.projectId,
          userId: user.id,
          projectRole: input.projectRole,
          permissions,
          isAdmin: permissions.isAdmin,
        },
        include: { user: { select: { id: true, email: true, name: true } } },
      })
    }),

  updateMember: requirePermission("canManageMembers")
    .input(memberUpdateSchema)
    .mutation(async ({ ctx, input }) => {
      // Scope the target to this project — a manager of project A must not
      // be able to mutate a member row of project B by guessing its id.
      const target = await ctx.prisma.projectMember.findUnique({ where: { id: input.memberId } })
      if (!target || target.projectId !== input.projectId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:member" })
      }

      const ownerId = ctx.projectOwnerId ?? (await ownerOf(ctx.prisma, input.projectId))
      const callerIsOwner = ownerId === ctx.dbUser.id

      // The owner's row is untouchable for everyone but the owner.
      if (target.userId === ownerId && !callerIsOwner) {
        throw new TRPCError({ code: "FORBIDDEN", message: "CANNOT_MODIFY_OWNER" })
      }

      const permissions = input.permissions
        ? normalizePermissions(input.permissions, ctx.projectLimits.granularPermissions)
        : undefined

      if (permissions) {
        // Nobody edits their own permissions (no self-escalation / lock-out).
        if (target.userId === ctx.dbUser.id) {
          throw new TRPCError({ code: "FORBIDDEN", message: "CANNOT_EDIT_SELF" })
        }
        // A non-admin manager may neither change an admin's permissions
        // (demotion) nor grant admin / member-management.
        if (!ctx.permissions.isAdmin && (target.isAdmin || hasManagerFlags(target.permissions))) {
          throw new TRPCError({ code: "FORBIDDEN", message: "CANNOT_ESCALATE" })
        }
        assertCanGrant(ctx.permissions, permissions)
      }

      return ctx.prisma.projectMember.update({
        where: { id: input.memberId },
        data: {
          projectRole: input.projectRole,
          ...(permissions ? { permissions, isAdmin: permissions.isAdmin } : {}),
        },
      })
    }),

  removeMember: requirePermission("canManageMembers")
    .input(z.object({ projectId: z.string(), memberId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const member = await ctx.prisma.projectMember.findUnique({ where: { id: input.memberId } })
      if (!member || member.projectId !== input.projectId) {
        throw new TRPCError({ code: "NOT_FOUND", message: "ENTITY_NOT_FOUND:member" })
      }
      const project = await ctx.prisma.project.findUnique({ where: { id: input.projectId } })
      if (project?.ownerId === member.userId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "CANNOT_REMOVE_OWNER" })
      }
      // A non-admin manager can't remove admins or other managers.
      if (!ctx.permissions.isAdmin && (member.isAdmin || hasManagerFlags(member.permissions))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "CANNOT_ESCALATE" })
      }
      await ctx.prisma.projectMember.delete({ where: { id: input.memberId } })
      return { ok: true }
    }),
})
