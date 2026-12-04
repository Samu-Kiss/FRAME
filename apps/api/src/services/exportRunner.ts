import { TRPCError } from "@trpc/server"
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
}

/**
 * Fails fast on inputs that can never succeed, so the queued path rejects
 * them before enqueueing (the sync path hits the same checks in renderExport).
 */
export function assertExportSpec(spec: Pick<ExportSpec, "type" | "entityId">): void {
  if (spec.type === "CALL_SHEET" && !spec.entityId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "ENTITY_REQUIRED:productionDay" })
  }
  if ((spec.type === "SLATE_PDF" || spec.type === "SLATE_PNG") && !spec.entityId) {
    throw new TRPCError({ code: "BAD_REQUEST", message: "ENTITY_REQUIRED:shot" })
  }
}

/** Renders one export in memory. Pure dispatch over the pdfExport seam (§2.14). */
export async function renderExport(spec: ExportSpec): Promise<ExportFile> {
  const { projectId, entityId, format } = spec
  switch (spec.type) {
    case "CALL_SHEET": {
      if (!entityId) throw new TRPCError({ code: "BAD_REQUEST", message: "ENTITY_REQUIRED:productionDay" })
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
      if (!entityId) throw new TRPCError({ code: "BAD_REQUEST", message: "ENTITY_REQUIRED:shot" })
      const { fields, shotNumber } = await resolveSlate(projectId, entityId)
      return spec.type === "SLATE_PNG"
        ? renderSlatePNG(fields, shotNumber)
        : renderSlatePDF(fields, shotNumber)
    }
    default:
      throw new TRPCError({ code: "BAD_REQUEST", message: "EXPORT_TYPE_NOT_AVAILABLE" })
  }
}

/**
 * Render + upload to Storage, returning a 1h signed URL. Shared by the
 * synchronous request path and the BullMQ worker. `onProgress` receives
 * coarse 0–100 milestones.
 */
export async function renderAndUpload(
  spec: ExportSpec,
  onProgress?: (pct: number) => void | Promise<void>,
): Promise<ExportResult> {
  await onProgress?.(10)
  const file = await renderExport(spec)
  await onProgress?.(70)
  const { signedUrl } = await uploadExport({
    projectId: spec.projectId,
    filename: file.filename,
    body: file.body,
    contentType: file.contentType,
  })
  await onProgress?.(100)
  return { url: signedUrl, filename: file.filename }
}
