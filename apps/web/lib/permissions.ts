"use client"

import type { PermissionSet } from "@frame/validators"
import { trpc } from "@/lib/trpc"

/**
 * What the current user may do in a project, from the (cached) project.get
 * query the project layout already loads. UX only — the API is the real gate.
 * While loading, `can()` is optimistic (true) so controls don't flicker away.
 */
export function useProjectAccess(projectId: string) {
  const project = trpc.project.get.useQuery({ projectId })
  const perms = project.data?.myPermissions as PermissionSet | undefined
  const isAdmin = perms?.isAdmin ?? false
  const can = (key: keyof PermissionSet): boolean => (perms ? perms.isAdmin || !!perms[key] : true)
  return { project, isAdmin, can, planLimits: project.data?.planLimits }
}
