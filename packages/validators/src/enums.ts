import { z } from "zod"

// Mirrors of the Prisma enums. Kept as literals so the validators
// package has zero dependency on the generated Prisma client.

export const projectTypeSchema = z.enum([
  "COMMERCIAL", "MUSIC_VIDEO", "SHORT_FILM", "FEATURE_FILM", "DOCUMENTARY", "CONTENT", "OTHER",
])
export const projectStatusSchema = z.enum([
  "DEVELOPMENT", "PRE_PRODUCTION", "PRODUCTION", "POST_PRODUCTION", "DELIVERED", "ARCHIVED",
])
export const departmentSchema = z.enum([
  "DIRECTION", "PRODUCTION", "PHOTOGRAPHY", "ART", "MAKEUP_HAIR", "WARDROBE", "SOUND", "POST", "TALENT", "CLIENT", "OTHER",
])
export const personTypeSchema = z.enum(["TALENT", "CREW", "POST_CREW", "CLIENT"])
export const crewTypeSchema = z.enum(["HEAD_OF_DEPARTMENT", "OPERATOR", "ASSISTANT"])
export const daylightTypeSchema = z.enum([
  "DAWN", "MORNING", "MIDDAY", "AFTERNOON", "SUNSET", "NIGHT", "DEEP_NIGHT", "STUDIO",
])
export const frameSizeSchema = z.enum([
  "ECU", "CU", "MCU", "MS", "MLS", "LS", "ELS", "AERIAL", "POV", "OTS", "TWO_SHOT", "INSERT", "OTHER",
])
export const cameraMovementSchema = z.enum([
  "STATIC", "PAN", "TILT", "DOLLY", "STEADICAM", "HANDHELD", "DRONE", "CRANE", "ZOOM", "PUSH_IN", "PULL_OUT", "ARC", "OTHER",
])
export const cameraAngleSchema = z.enum([
  "EYE_LEVEL", "HIGH_ANGLE", "LOW_ANGLE", "DUTCH", "BIRDS_EYE", "WORMS_EYE",
])
export const shotStatusSchema = z.enum([
  "NOT_FILMED", "IN_PROGRESS", "FILMED", "APPROVED", "DISCARDED",
])
export const locationTypeSchema = z.enum([
  "INTERIOR", "EXTERIOR", "STUDIO", "NATURAL", "URBAN", "RURAL", "WATER", "OTHER",
])
export const permitStatusSchema = z.enum(["NOT_REQUIRED", "PENDING", "IN_PROCESS", "OBTAINED"])
export const propCategorySchema = z.enum([
  "PROP", "SET_DRESSING", "VEHICLE", "FOOD", "WEAPON", "DOCUMENT", "TECH", "OTHER",
])
export const propStatusSchema = z.enum([
  "SEARCHING", "IN_FABRICATION", "CONFIRMED", "IN_STORAGE", "ON_SET", "RETURNED",
])
export const propSourceSchema = z.enum(["OWN", "RENTED", "PURCHASED", "BORROWED"])
export const stylingItemStatusSchema = z.enum(["SEARCHING", "CONFIRMED", "ON_LOAN", "PURCHASED"])
export const equipmentTypeSchema = z.enum([
  "CAMERA", "LENS", "STEADICAM", "SLIDER", "DRONE", "LIGHTING", "SOUND", "GRIP", "OTHER",
])
export const taskStatusSchema = z.enum(["PENDING", "IN_PROGRESS", "DONE", "BLOCKED", "CANCELLED"])
export const taskPrioritySchema = z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"])
export const scheduleBlockTypeSchema = z.enum([
  "SETUP", "SHOOTING", "CATERING", "BREAK", "WARDROBE_CHANGE", "TRAVEL", "PICKUP", "WRAP", "OTHER",
])
export const productionDayStatusSchema = z.enum(["PLANNED", "IN_PROGRESS", "COMPLETED", "POSTPONED"])
export const exportTypeSchema = z.enum([
  "CALL_SHEET", "SHOT_LIST", "PRODUCTION_SCHEDULE", "SCENE_BREAKDOWN", "SCRIPT",
  "STRIPBOARD", "TALENT_SCHEDULE", "PROPS_LIST", "EQUIPMENT_LIST", "SLATE_PDF", "SLATE_PNG",
])

export const timeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM")

// ── Payload size caps ─────────────────────────────────────────
// Serialized-JSON length caps keep one field from ballooning a DB row or a
// request. Generous vs. real data (a feature-length screenplay is ~1 MB of
// TipTap JSON); the API's tRPC body limit (5 MB) is the outer bound.
export const MAX_RICH_TEXT_CHARS = 200_000
export const MAX_SCRIPT_CHARS = 4_000_000
export const MAX_URL_LENGTH = 2_000

/** True when `value` serializes to at most `max` JSON characters. */
export function jsonWithin(value: unknown, max: number): boolean {
  try {
    const json = JSON.stringify(value)
    return json === undefined || json.length <= max
  } catch {
    return false // cyclic / non-serializable
  }
}

/** TipTap JSON doc, capped at MAX_RICH_TEXT_CHARS serialized characters. */
export const richTextSchema = z
  .record(z.string(), z.unknown())
  .refine((v) => jsonWithin(v, MAX_RICH_TEXT_CHARS), { message: "RICH_TEXT_TOO_LARGE" })

/** True for absolute http(s) URLs only (rejects javascript:, data:, file:, …). */
export function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value)
    return protocol === "http:" || protocol === "https:"
  } catch {
    return false
  }
}

/** Absolute http(s) URL — these render as links in the web app, so no other schemes. */
export const httpUrlSchema = z
  .string()
  .trim()
  .max(MAX_URL_LENGTH)
  .refine(isHttpUrl, { message: "URL must start with http:// or https://" })

/** Short free-text tag lists (amenities, software, sound effects…). */
export const tagListSchema = z.array(z.string().max(200)).max(100)
