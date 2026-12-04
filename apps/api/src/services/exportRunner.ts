import type { ExportType } from "@frame/db"
import { uploadExport } from "../lib/storage.js"
import {
  generateCallSheet, generateShotListPdf, generateShotListCsv, generateScriptPdf,
  generateProductionSchedule, generateSceneBreakdown, generateTalentSchedule,
  generatePropsListPdf, generatePropsListCsv, generateEquipmentListPdf, generateEquipmentListCsv,
  generateStripboard,
  type ExportFile,
} from "./pdfExport.js"
import { resolveSlate } from "./slate.js"
import { renderSlatePDF, renderSlatePNG } from "./slateRender.js"
import { DomainError, notFound } from "./errors.js"
import { env } from "../env.js"

export type ExportFormat = "pdf" | "csv" | "png"

export interface ExportSpec {
  projectId: string
  type: ExportType
  entityId?: string | null
  format: ExportFormat
}

export interface ExportResult {
  url: string
  filename: string
  /** Object path in the private exports bucket — persisted, re-signed on read. */
  storagePath?: string
}

/** Signed export URLs live 1h (§2.9); rows keep the path and re-sign on read. */
export const EXPORT_URL_TTL_SEC = 3600

/**
 * Fails fast on inputs that can never succeed, so the queued path rejects
 * them before enqueueing (the sync path hits the same checks in renderExport).
 */
export function assertExportSpec(spec: Pick<ExportSpec, "type" | "entityId">): void {
  if (spec.type === "CALL_SHEET" && !spec.entityId) {
    throw new DomainError("ENTITY_REQUIRED:productionDay", { permanent: true })
  }
  if ((spec.type === "SLATE_PDF" || spec.type === "SLATE_PNG") && !spec.entityId) {
    throw new DomainError("ENTITY_REQUIRED:shot", { permanent: true })
  }
}

/** Renders one export in memory. Pure dispatch over the pdfExport seam (§2.14). */
export async function renderExport(spec: ExportSpec): Promise<ExportFile> {
  try {
    return await dispatchRender(spec)
  } catch (err) {
    // `findUniqueOrThrow` in the generators → Prisma P2025: the project or
    // entity was deleted. Permanent — retrying cannot bring it back.
    if (isPrismaNotFound(err)) {
      const model = (err as { meta?: { modelName?: string } }).meta?.modelName
      throw notFound(model ? model.charAt(0).toLowerCase() + model.slice(1) : "entity")
    }
    throw err
  }
}

function isPrismaNotFound(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "P2025"
}

async function dispatchRender(spec: ExportSpec): Promise<ExportFile> {
  const { projectId, entityId, format } = spec
  switch (spec.type) {
    case "CALL_SHEET": {
      if (!entityId) throw new DomainError("ENTITY_REQUIRED:productionDay", { permanent: true })
      return generateCallSheet(projectId, entityId)
    }
    case "SHOT_LIST":
      return format === "csv" ? generateShotListCsv(projectId) : generateShotListPdf(projectId)
    case "SCRIPT":
      return generateScriptPdf(projectId)
    case "PRODUCTION_SCHEDULE":
      return generateProductionSchedule(projectId)
    case "SCENE_BREAKDOWN":
      return generateSceneBreakdown(projectId)
    case "TALENT_SCHEDULE":
      return generateTalentSchedule(projectId)
    case "PROPS_LIST":
      return format === "csv" ? generatePropsListCsv(projectId) : generatePropsListPdf(projectId)
    case "EQUIPMENT_LIST":
      return format === "csv" ? generateEquipmentListCsv(projectId) : generateEquipmentListPdf(projectId)
    case "STRIPBOARD":
      return generateStripboard(projectId)
    case "SLATE_PDF":
    case "SLATE_PNG": {
      if (!entityId) throw new DomainError("ENTITY_REQUIRED:shot", { permanent: true })
      const { fields, shotNumber } = await resolveSlate(projectId, entityId)
      return spec.type === "SLATE_PNG"
        ? renderSlatePNG(fields, shotNumber)
        : renderSlatePDF(fields, shotNumber)
    }
    default:
      throw new DomainError("EXPORT_TYPE_NOT_AVAILABLE", { permanent: true })
  }
}

/**
 * Render + upload to Storage, returning a 1h signed URL and the storage
 * path. Shared by the synchronous request path and the BullMQ worker.
 * `onProgress` receives coarse 0–100 milestones.
 */
export async function renderAndUpload(
  spec: ExportSpec,
  onProgress?: (pct: number) => void | Promise<void>,
): Promise<ExportResult> {
  await onProgress?.(10)
  const file = await renderExport(spec)
  await onProgress?.(70)
  const { signedUrl, storagePath } = await uploadExport({
    projectId: spec.projectId,
    filename: file.filename,
    body: file.body,
    contentType: file.contentType,
  })
  await onProgress?.(100)
  return { url: signedUrl, filename: file.filename, storagePath }
}

/**
 * Fresh signed URL for a stored export (null if signing fails). The Supabase
 * client is imported lazily so unit tests and the queue module graph don't
 * need Supabase env at import time.
 */
export async function signExportPath(storagePath: string, ttlSec: number = EXPORT_URL_TTL_SEC): Promise<string | null> {
  const { supabaseAdmin } = await import("../lib/supabase.js")
  const { data, error } = await supabaseAdmin.storage.from(env.STORAGE_BUCKET).createSignedUrl(storagePath, ttlSec)
  if (error || !data) {
    console.error("[exports] could not sign", storagePath, error?.message)
    return null
  }
  return data.signedUrl
}
