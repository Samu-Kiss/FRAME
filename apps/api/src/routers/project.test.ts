import { describe, it, expect, vi, beforeEach } from "vitest"
import { FULL_PERMISSIONS, READ_ONLY_PERMISSIONS, type PermissionSet } from "@frame/validators"

const mocks = vi.hoisted(() => ({ cloneProject: vi.fn(async () => ({ id: "new_project" })) }))
vi.mock("../services/cloneProject.js", () => ({ cloneProject: mocks.cloneProject }))

import { projectRouter, DEMO_OWNER_EMAIL } from "./project.js"

const MANAGER: PermissionSet = { ...READ_ONLY_PERMISSIONS, canManageMembers: true }
const EDITOR: PermissionSet = { ...FULL_PERMISSIONS, canManageMembers: false, isAdmin: false }

interface MemberRow { id: string; projectId: string; userId: string; isAdmin: boolean; permissions: PermissionSet }

function makePrisma(opts: {
  caller: { isAdmin: boolean; permissions: PermissionSet } | null
  ownerId?: string
  ownerPlan?: "FREE" | "PRO" | "TEAM"
  target?: MemberRow
  source?: Record<string, unknown> | null
}) {
  const ownerId = opts.ownerId ?? "owner"
  return {
    user: {
      upsert: vi.fn(async () => ({ id: "u1", email: "a@b.c", name: "A", plan: "FREE" })),
      findUnique: vi.fn(async () => ({ id: "u2", email: "new@example.com" })),
    },
    projectMember: {
      findUnique: vi.fn(async ({ where }: { where: { id?: string } }) => {
        if (where.id) return opts.target ?? null
        return opts.caller
          ? { ...opts.caller, project: { ownerId, owner: { plan: opts.ownerPlan ?? "TEAM" } } }
          : null
      }),
      count: vi.fn(async () => 1),
      create: vi.fn(async ({ data }: { data: unknown }) => data),
      update: vi.fn(async ({ data }: { data: unknown }) => data),
    },
    project: {
      findUnique: vi.fn(async () => opts.source ?? null),
      count: vi.fn(async () => 0),
    },
  }
}

const callerFor = (prisma: ReturnType<typeof makePrisma>) =>
  projectRouter.createCaller({
    user: { id: "u1", email: "a@b.c", name: "A" },
    prisma: prisma as never,
    ip: "127.0.0.1",
  } as never)

const target = (over: Partial<MemberRow> = {}): MemberRow => ({
  id: "m2", projectId: "p1", userId: "u2", isAdmin: false, permissions: EDITOR, ...over,
})

beforeEach(() => vi.clearAllMocks())

describe("project.addMember — escalation rules", () => {
  it("a non-admin manager cannot add an admin", async () => {
    const prisma = makePrisma({ caller: { isAdmin: false, permissions: MANAGER } })
    await expect(
      callerFor(prisma).addMember({ projectId: "p1", email: "new@example.com", projectRole: "x", permissions: FULL_PERMISSIONS }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", message: "CANNOT_ESCALATE" })
    expect(prisma.projectMember.create).not.toHaveBeenCalled()
  })

  it("a non-admin manager cannot grant canManageMembers", async () => {
    const prisma = makePrisma({ caller: { isAdmin: false, permissions: MANAGER } })
    await expect(
      callerFor(prisma).addMember({ projectId: "p1", email: "new@example.com", projectRole: "x", permissions: MANAGER }),
    ).rejects.toMatchObject({ message: "CANNOT_ESCALATE" })
  })

  it("a non-admin manager can add a plain editor", async () => {
    const prisma = makePrisma({ caller: { isAdmin: false, permissions: MANAGER } })
    await callerFor(prisma).addMember({ projectId: "p1", email: "new@example.com", projectRole: "x", permissions: EDITOR })
    expect(prisma.projectMember.create).toHaveBeenCalled()
  })

  it("an admin can add an admin", async () => {
    const prisma = makePrisma({ caller: { isAdmin: true, permissions: FULL_PERMISSIONS } })
    await callerFor(prisma).addMember({ projectId: "p1", email: "new@example.com", projectRole: "x", permissions: FULL_PERMISSIONS })
    expect(prisma.projectMember.create).toHaveBeenCalled()
  })

  it("collaborator cap follows the project OWNER's plan, not the caller's", async () => {
    // caller is FREE (cap 3) but owner is TEAM (unlimited) → allowed
    const prisma = makePrisma({ caller: { isAdmin: true, permissions: FULL_PERMISSIONS }, ownerPlan: "TEAM" })
    prisma.projectMember.count.mockResolvedValue(10)
    await callerFor(prisma).addMember({ projectId: "p1", email: "new@example.com", projectRole: "x", permissions: EDITOR })
    expect(prisma.projectMember.create).toHaveBeenCalled()

    const free = makePrisma({ caller: { isAdmin: true, permissions: FULL_PERMISSIONS }, ownerPlan: "FREE" })
    free.projectMember.count.mockResolvedValue(3)
    await expect(
      callerFor(free).addMember({ projectId: "p1", email: "new@example.com", projectRole: "x", permissions: EDITOR }),
    ).rejects.toMatchObject({ message: "PLAN_LIMIT_EXCEEDED:collaborators" })
  })
})

describe("project.updateMember — escalation rules", () => {
  it("a non-admin manager cannot promote a member to admin", async () => {
    const prisma = makePrisma({ caller: { isAdmin: false, permissions: MANAGER }, target: target() })
    await expect(
      callerFor(prisma).updateMember({ projectId: "p1", memberId: "m2", permissions: FULL_PERMISSIONS }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", message: "CANNOT_ESCALATE" })
    expect(prisma.projectMember.update).not.toHaveBeenCalled()
  })

  it("a non-admin manager cannot demote an admin", async () => {
    const prisma = makePrisma({
      caller: { isAdmin: false, permissions: MANAGER },
      target: target({ isAdmin: true, permissions: FULL_PERMISSIONS }),
    })
    await expect(
      callerFor(prisma).updateMember({ projectId: "p1", memberId: "m2", permissions: READ_ONLY_PERMISSIONS }),
    ).rejects.toMatchObject({ message: "CANNOT_ESCALATE" })
  })

  it("nobody but the owner can modify the owner's row", async () => {
    const prisma = makePrisma({
      caller: { isAdmin: true, permissions: FULL_PERMISSIONS },
      ownerId: "u2",
      target: target({ userId: "u2", isAdmin: true, permissions: FULL_PERMISSIONS }),
    })
    await expect(
      callerFor(prisma).updateMember({ projectId: "p1", memberId: "m2", permissions: READ_ONLY_PERMISSIONS }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", message: "CANNOT_MODIFY_OWNER" })
    await expect(
      callerFor(prisma).updateMember({ projectId: "p1", memberId: "m2", projectRole: "Intern" }),
    ).rejects.toMatchObject({ message: "CANNOT_MODIFY_OWNER" })
  })

  it("a caller cannot change their own permissions", async () => {
    const prisma = makePrisma({
      caller: { isAdmin: false, permissions: MANAGER },
      target: target({ id: "m1", userId: "u1", permissions: MANAGER }),
    })
    await expect(
      callerFor(prisma).updateMember({ projectId: "p1", memberId: "m1", permissions: FULL_PERMISSIONS }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", message: "CANNOT_EDIT_SELF" })
  })

  it("an admin can promote a member", async () => {
    const prisma = makePrisma({ caller: { isAdmin: true, permissions: FULL_PERMISSIONS }, target: target() })
    await callerFor(prisma).updateMember({ projectId: "p1", memberId: "m2", permissions: FULL_PERMISSIONS })
    expect(prisma.projectMember.update).toHaveBeenCalled()
  })

  it("rejects a member row of another project", async () => {
    const prisma = makePrisma({
      caller: { isAdmin: true, permissions: FULL_PERMISSIONS },
      target: target({ projectId: "other" }),
    })
    await expect(
      callerFor(prisma).updateMember({ projectId: "p1", memberId: "m2", projectRole: "x" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" })
  })
})

describe("project.createFromTemplate — clone permission", () => {
  const src = (members: Array<{ id: string; isAdmin: boolean }>, over: Record<string, unknown> = {}) => ({
    id: "src", ownerId: "someone", creationSource: "blank", owner: { email: "x@y.z" }, members, ...over,
  })

  it("rejects a non-member", async () => {
    const prisma = makePrisma({ caller: null, source: src([]) })
    await expect(
      callerFor(prisma).createFromTemplate({ title: "Copy", source: "clone", sourceProjectId: "src" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", message: "NOT_A_MEMBER" })
    expect(mocks.cloneProject).not.toHaveBeenCalled()
  })

  it("rejects a plain (non-admin) member", async () => {
    const prisma = makePrisma({ caller: null, source: src([{ id: "m", isAdmin: false }]) })
    await expect(
      callerFor(prisma).createFromTemplate({ title: "Copy", source: "clone", sourceProjectId: "src" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN", message: "MISSING_PERMISSION:isAdmin" })
    expect(mocks.cloneProject).not.toHaveBeenCalled()
  })

  it("allows an admin member and the owner", async () => {
    const prisma = makePrisma({ caller: null, source: src([{ id: "m", isAdmin: true }]) })
    await callerFor(prisma).createFromTemplate({ title: "Copy", source: "clone", sourceProjectId: "src" })
    const owner = makePrisma({ caller: null, source: src([], { ownerId: "u1" }) })
    await callerFor(owner).createFromTemplate({ title: "Copy", source: "clone", sourceProjectId: "src" })
    expect(mocks.cloneProject).toHaveBeenCalledTimes(2)
  })

  it("demo: rejects a demo_template project not owned by the demo user", async () => {
    const prisma = makePrisma({ caller: null, source: src([], { creationSource: "demo_template" }) })
    await expect(
      callerFor(prisma).createFromTemplate({ title: "Copy", source: "demo", sourceProjectId: "src" }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST", message: "NOT_A_DEMO_TEMPLATE" })
  })

  it("demo: copies of the real demo are stored as cloned_project, never demo_template", async () => {
    const prisma = makePrisma({
      caller: null,
      source: src([], { creationSource: "demo_template", owner: { email: DEMO_OWNER_EMAIL } }),
    })
    await callerFor(prisma).createFromTemplate({ title: "Copy", source: "demo", sourceProjectId: "src" })
    expect(mocks.cloneProject).toHaveBeenCalledWith(expect.objectContaining({ creationSource: "cloned_project" }))
  })
})
