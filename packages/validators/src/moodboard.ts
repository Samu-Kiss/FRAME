import { z } from "zod"
import { isHttpUrl } from "./enums.js"

export const moodboardItemTypeSchema = z.enum(["IMAGE", "VIDEO_REF", "COLOR_SWATCH", "TEXT_NOTE", "URL_EMBED"])

/** Item types whose `content` is rendered as a link — must be http(s). */
const LINK_TYPES: ReadonlySet<string> = new Set(["URL_EMBED", "VIDEO_REF"])

/** Schemes that execute or exfiltrate when used as an href. */
const DANGEROUS_SCHEME = /^\s*(javascript|data|vbscript|file):/i

const contentSchema = z.string().max(2000)

export const moodboardGetSchema = z.object({
  projectId: z.string(),
  sceneId: z.string().optional(), // omit → the project board (§4.10)
})

export const moodboardItemCreateSchema = z
  .object({
    projectId: z.string(),
    boardId: z.string(),
    type: moodboardItemTypeSchema,
    assetId: z.string().optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    content: contentSchema.optional(),
    caption: z.string().max(300).optional(),
    posX: z.number().optional(),
    posY: z.number().optional(),
    width: z.number().min(40).max(2000).optional(),
    height: z.number().min(40).max(2000).optional(),
  })
  .superRefine((val, ctx) => {
    if (LINK_TYPES.has(val.type) && val.content !== undefined && !isHttpUrl(val.content.trim())) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "URL must start with http:// or https://",
        path: ["content"],
      })
    }
  })

export const moodboardItemUpdateSchema = z.object({
  projectId: z.string(),
  itemId: z.string(),
  data: z.object({
    posX: z.number().optional(),
    posY: z.number().optional(),
    width: z.number().min(40).max(2000).optional(),
    height: z.number().min(40).max(2000).optional(),
    caption: z.string().max(300).nullable().optional(),
    // The item type isn't part of the update payload, so reject script-capable
    // schemes outright (link items are created http(s)-only above).
    content: contentSchema
      .refine((v) => !DANGEROUS_SCHEME.test(v), { message: "Unsupported URL scheme" })
      .optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    order: z.number().int().optional(),
  }),
})

export const moodboardLayoutSchema = z.object({
  projectId: z.string(),
  boardId: z.string(),
  layout: z.enum(["freeform", "grid"]),
})
