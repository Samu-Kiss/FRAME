import type { PlanTier } from "@frame/db"
import { PLAN_LIMITS } from "../config/plans.js"

// Pure helpers for the multipart /upload endpoint (server.ts). Kept free of
// Supabase/env imports so they're unit-testable.

/** Max bytes for one uploaded image (matches the public bucket's fileSizeLimit). */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024

/** Upload scopes the web app sends (storage path segment). */
export const UPLOAD_SCOPES = ["moodboard", "references"] as const
export type UploadScope = (typeof UPLOAD_SCOPES)[number]

export function parseUploadScope(value: unknown): UploadScope | null {
  if (value === null || value === undefined || value === "") return "moodboard"
  return typeof value === "string" && (UPLOAD_SCOPES as readonly string[]).includes(value)
    ? (value as UploadScope)
    : null
}

export type ImageMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif"

/** Bytes needed by sniffImageType. */
export const SNIFF_BYTES = 12

/**
 * Detects the image type from magic bytes, ignoring the client-declared MIME.
 * Raster only — SVG is deliberately unsupported (inline scripts → stored XSS).
 */
export function sniffImageType(head: Uint8Array): ImageMime | null {
  const at = (i: number) => head[i]
  const ascii = (from: number, to: number) => String.fromCharCode(...head.subarray(from, to))
  if (head.length >= 8 && at(0) === 0x89 && ascii(1, 4) === "PNG" && at(4) === 0x0d && at(5) === 0x0a && at(6) === 0x1a && at(7) === 0x0a) {
    return "image/png"
  }
  if (head.length >= 3 && at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "image/jpeg"
  if (head.length >= 6 && (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a")) return "image/gif"
  if (head.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp"
  return null
}

/**
 * Makes a user-controlled string safe as ONE storage-path segment: ASCII
 * word chars, dot and dash only, no leading dots (so never "." / ".."),
 * bounded length. Keeps the tail (where the extension lives).
 */
export function safePathSegment(value: string, maxLength = 80, fallback = "file"): string {
  const cleaned = value
    .normalize("NFKD")
    .replace(/[^\w.\-]+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[.\-_]+/, "")
    .slice(-maxLength)
  return cleaned || fallback
}

// ── Plan storage quota ─────────────────────────────────────────

type QuotaDb = {
  project: {
    findUnique(args: {
      where: { id: string }
      select: { ownerId: true; owner: { select: { plan: true } } }
    }): Promise<{ ownerId: string; owner: { plan: PlanTier | string } } | null>
  }
  asset: {
    aggregate(args: {
      where: { project: { ownerId: string } }
      _sum: { size: true }
    }): Promise<{ _sum: { size: number | null } }>
  }
}

export interface StorageQuota {
  allowed: boolean
  usedBytes: number
  limitBytes: number
}

/**
 * Storage quota for an upload into `projectId`: the PROJECT OWNER's plan
 * (`storageMB`) applies to the sum of Asset.size across every project they
 * own — collaborators uploading spend the owner's quota.
 */
export async function checkStorageQuota(db: QuotaDb, projectId: string, incomingBytes: number): Promise<StorageQuota> {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: { ownerId: true, owner: { select: { plan: true } } },
  })
  if (!project) return { allowed: false, usedBytes: 0, limitBytes: 0 }
  const plan = PLAN_LIMITS[project.owner.plan as PlanTier] ?? PLAN_LIMITS.FREE
  const limitBytes = plan.storageMB * 1024 * 1024
  const agg = await db.asset.aggregate({ where: { project: { ownerId: project.ownerId } }, _sum: { size: true } })
  const usedBytes = agg._sum.size ?? 0
  return { allowed: usedBytes + incomingBytes <= limitBytes, usedBytes, limitBytes }
}

// ── Membership ─────────────────────────────────────────────────

type MembershipDb = {
  projectMember: {
    findUnique(args: { where: { projectId_userId: { projectId: string; userId: string } } }): Promise<unknown>
  }
}

/** The (projectId, userId) membership row, or null. Shared lookup for non-tRPC routes. */
export async function findMembership<D extends MembershipDb>(
  db: D,
  projectId: string,
  userId: string,
): Promise<Awaited<ReturnType<D["projectMember"]["findUnique"]>> | null> {
  return (await db.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
  })) as Awaited<ReturnType<D["projectMember"]["findUnique"]>> | null
}
