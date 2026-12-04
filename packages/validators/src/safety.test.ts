import { describe, it, expect } from "vitest"
import { httpUrlSchema, isHttpUrl, richTextSchema, MAX_RICH_TEXT_CHARS, tagListSchema } from "./enums.js"
import { talentDetailsSchema } from "./person.js"
import { moodboardItemCreateSchema, moodboardItemUpdateSchema } from "./moodboard.js"
import { scriptUpdateSchema } from "./project.js"
import { locationCreateSchema } from "./location.js"

describe("http(s)-only URLs", () => {
  it("isHttpUrl accepts http/https and rejects other schemes", () => {
    expect(isHttpUrl("https://blanco.co/maria-vargas")).toBe(true)
    expect(isHttpUrl("http://example.com")).toBe(true)
    expect(isHttpUrl("javascript:alert(1)")).toBe(false)
    expect(isHttpUrl("JaVaScRiPt:alert(1)")).toBe(false)
    expect(isHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false)
    expect(isHttpUrl("file:///etc/passwd")).toBe(false)
    expect(isHttpUrl("not a url")).toBe(false)
  })

  it("httpUrlSchema enforces scheme and length", () => {
    expect(httpUrlSchema.safeParse("https://vimeo.com/1").success).toBe(true)
    expect(httpUrlSchema.safeParse("javascript:alert(1)").success).toBe(false)
    expect(httpUrlSchema.safeParse(`https://x.com/${"a".repeat(2100)}`).success).toBe(false)
  })

  it("talent portfolio only accepts http(s) URLs", () => {
    expect(talentDetailsSchema.safeParse({ portfolio: ["https://blanco.co/maria-vargas"] }).success).toBe(true)
    expect(talentDetailsSchema.safeParse({ portfolio: ["javascript:alert(1)"] }).success).toBe(false)
  })
})

describe("moodboard item URLs", () => {
  const base = { projectId: "p1", boardId: "b1" }

  it("URL_EMBED / VIDEO_REF content must be http(s)", () => {
    expect(moodboardItemCreateSchema.safeParse({ ...base, type: "URL_EMBED", content: "https://pin.it/x" }).success).toBe(true)
    expect(moodboardItemCreateSchema.safeParse({ ...base, type: "URL_EMBED", content: "javascript:alert(1)" }).success).toBe(false)
    expect(moodboardItemCreateSchema.safeParse({ ...base, type: "VIDEO_REF", content: "data:text/html,x" }).success).toBe(false)
  })

  it("text notes keep free text", () => {
    expect(moodboardItemCreateSchema.safeParse({ ...base, type: "TEXT_NOTE", content: "note: warm palette" }).success).toBe(true)
  })

  it("updates reject script-capable schemes", () => {
    const upd = (content: string) => moodboardItemUpdateSchema.safeParse({ projectId: "p1", itemId: "i1", data: { content } })
    expect(upd("https://example.com").success).toBe(true)
    expect(upd("just a note").success).toBe(true)
    expect(upd(" javascript:alert(1)").success).toBe(false)
  })
})

describe("payload size caps", () => {
  it("rich text is capped", () => {
    const small = { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "hi" }] }] }
    expect(richTextSchema.safeParse(small).success).toBe(true)
    const huge = { type: "doc", content: [{ type: "text", text: "x".repeat(MAX_RICH_TEXT_CHARS) }] }
    expect(richTextSchema.safeParse(huge).success).toBe(false)
  })

  it("script content accepts feature-length docs but not unbounded ones", () => {
    const block = { type: "screenplayBlock", attrs: { blockType: "action" }, content: [{ type: "text", text: "A".repeat(200) }] }
    const feature = { type: "doc", content: Array.from({ length: 4000 }, () => block) } // ~1 MB
    expect(scriptUpdateSchema.safeParse({ projectId: "p1", content: feature }).success).toBe(true)
    const tooBig = { type: "doc", content: [{ type: "text", text: "x".repeat(4_100_000) }] }
    expect(scriptUpdateSchema.safeParse({ projectId: "p1", content: tooBig }).success).toBe(false)
  })

  it("tag lists are bounded", () => {
    expect(tagListSchema.safeParse(["wifi", "parking"]).success).toBe(true)
    expect(tagListSchema.safeParse(Array.from({ length: 101 }, () => "x")).success).toBe(false)
    expect(locationCreateSchema.safeParse({ projectId: "p1", name: "L", type: "INTERIOR", amenities: ["a".repeat(201)] }).success).toBe(false)
  })
})
