import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"

// The SDK is fully mocked — no network calls to Anthropic in tests.
const { create, ctorArgs } = vi.hoisted(() => ({ create: vi.fn(), ctorArgs: [] as unknown[] }))
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status?: number
  }
  class Anthropic {
    static APIError = APIError
    messages = { create }
    constructor(opts: unknown) {
      ctorArgs.push(opts)
    }
  }
  return { default: Anthropic, Anthropic }
})

import {
  aiBreakdownScript, chunkDoc, BREAKDOWN_TOOL, isAiBreakdownConfigured,
  MAX_CHUNK_CHARS, MAX_CHUNKS, MAX_SCRIPT_CHARS,
} from "./breakdownAi.js"
import { breakdownScript } from "./breakdown.js"

const block = (blockType: string, text: string) => ({
  type: "screenplayBlock",
  attrs: { blockType },
  content: [{ type: "text", text }],
})

const doc = {
  type: "doc",
  content: [
    block("sceneHeading", "INT. DINER - NIGHT"),
    block("action", "MAYA slides a revolver across the counter. Rain hammers the windows."),
    block("character", "MAYA"),
    block("dialogue", "Keep it."),
    block("sceneHeading", "EXT. HIGHWAY - DAWN"),
    block("action", "A red 1968 Mustang tears past."),
    block("character", "LEO (V.O.)"),
    block("dialogue", "She never looked back."),
  ],
}

const validScenes = [
  {
    heading: "INT. DINER - NIGHT",
    intExt: "INT",
    location: "DINER",
    daylight: "NIGHT",
    action: "Maya hands over a revolver during a storm.",
    characters: ["MAYA", "maya"],
    props: ["revolver"],
    wardrobe: ["MAYA: wet raincoat"],
    vehicles: [],
    sfx: ["rain on windows"],
    makeup: [],
    extras: ["DINER PATRONS (4)"],
  },
  {
    heading: "EXT. HIGHWAY - DAWN",
    intExt: "UNKNOWN",
    location: "HIGHWAY",
    daylight: "DAWN",
    action: "A Mustang speeds by.",
    characters: ["LEO (V.O.)"],
    props: [],
    wardrobe: [],
    vehicles: ["red 1968 Mustang"],
    sfx: [],
    makeup: [],
    extras: [],
  },
]

const toolResponse = (input: unknown) => ({
  stop_reason: "tool_use",
  content: [{ type: "tool_use", id: "toolu_1", name: "submit_breakdown", input }],
})

let warn: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  create.mockReset()
  ctorArgs.length = 0
  process.env.ANTHROPIC_API_KEY = "sk-ant-test-not-a-real-key"
  delete process.env.ANTHROPIC_MODEL
  warn = vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  delete process.env.ANTHROPIC_API_KEY
  warn.mockRestore()
})

describe("aiBreakdownScript", () => {
  it("parses a valid tool response into the breakdown result", async () => {
    create.mockResolvedValueOnce(toolResponse({ scenes: validScenes }))

    const out = await aiBreakdownScript(doc)

    expect(out.source).toBe("ai")
    expect(out.fallbackReason).toBeUndefined()
    expect(out.result.scenes).toHaveLength(2)
    expect(out.result.scenes[0]).toMatchObject({
      intExt: "INT",
      daylight: "NIGHT",
      characters: ["MAYA"], // deduped
      props: ["revolver"],
      sfx: ["rain on windows"],
      extras: ["DINER PATRONS (4)"],
    })
    expect(out.result.scenes[1]).toMatchObject({ intExt: null, characters: ["LEO"], vehicles: ["red 1968 Mustang"] })
    expect(out.result.characters).toEqual(["MAYA", "LEO"])
  })

  it("sends the request with the tool, cached system prompt, default model and rules hint", async () => {
    create.mockResolvedValueOnce(toolResponse({ scenes: validScenes }))
    await aiBreakdownScript(doc)

    expect(create).toHaveBeenCalledTimes(1)
    const params = create.mock.calls[0]![0]
    expect(params.model).toBe("claude-sonnet-5-5")
    expect(params.max_tokens).toBeGreaterThan(0)
    expect(params.tools).toEqual([BREAKDOWN_TOOL])
    expect(params.system[0].cache_control).toEqual({ type: "ephemeral" })
    const text = params.messages[0].content[0].text as string
    expect(text).toContain("INT. DINER - NIGHT")
    expect(text).toContain("<draft_breakdown>")
    expect(ctorArgs[0]).toMatchObject({ apiKey: "sk-ant-test-not-a-real-key", maxRetries: 1 })
  })

  it("honours ANTHROPIC_MODEL", async () => {
    process.env.ANTHROPIC_MODEL = "claude-opus-5-5"
    create.mockResolvedValueOnce(toolResponse({ scenes: validScenes }))
    await aiBreakdownScript(doc)
    expect(create.mock.calls[0]![0].model).toBe("claude-opus-5-5")
  })

  it("falls back to the rule-based result when the tool input is invalid", async () => {
    create.mockResolvedValueOnce(toolResponse({ scenes: [{ heading: "INT. DINER", daylight: "TEATIME" }] }))
    const out = await aiBreakdownScript(doc)
    expect(out.source).toBe("rules")
    expect(out.fallbackReason).toBe("error")
    expect(out.result).toEqual(breakdownScript(doc))
  })

  it("falls back when the model answers without calling the tool", async () => {
    create.mockResolvedValueOnce({ stop_reason: "end_turn", content: [{ type: "text", text: "Here you go" }] })
    const out = await aiBreakdownScript(doc)
    expect(out.source).toBe("rules")
    expect(out.result).toEqual(breakdownScript(doc))
  })

  it("falls back on API errors / timeouts and never logs the key", async () => {
    create.mockRejectedValueOnce(Object.assign(new Error("Request timed out."), { name: "APIConnectionTimeoutError" }))
    const out = await aiBreakdownScript(doc)
    expect(out.source).toBe("rules")
    expect(out.fallbackReason).toBe("error")
    const logged = warn.mock.calls.flat().join(" ")
    expect(logged).toContain("APIConnectionTimeoutError")
    expect(logged).not.toContain("sk-ant-test-not-a-real-key")
  })

  it("uses rules mode without calling the SDK when ANTHROPIC_API_KEY is missing", async () => {
    delete process.env.ANTHROPIC_API_KEY
    expect(isAiBreakdownConfigured()).toBe(false)
    const out = await aiBreakdownScript(doc)
    expect(out).toEqual({ result: breakdownScript(doc), source: "rules", fallbackReason: "not_configured" })
    expect(create).not.toHaveBeenCalled()
    expect(ctorArgs).toHaveLength(0)
  })
})

describe("chunkDoc", () => {
  it("runs one request per chunk for long scripts and merges results in script order", async () => {
    const big = {
      type: "doc",
      content: [
        block("sceneHeading", "INT. DINER - NIGHT"),
        block("action", "a".repeat(25_000)),
        block("sceneHeading", "EXT. HIGHWAY - DAWN"),
        block("action", "b".repeat(25_000)),
      ],
    }
    // resolve out of order to prove ordering comes from chunk index, not completion
    create.mockImplementation(async (params: { messages: { content: { text: string }[] }[] }) => {
      const text = params.messages[0]!.content[0]!.text
      if (text.includes("DINER")) {
        await new Promise((r) => setTimeout(r, 20))
        return toolResponse({ scenes: [validScenes[0]] })
      }
      return toolResponse({ scenes: [validScenes[1]] })
    })
    const out = await aiBreakdownScript(big)
    expect(create).toHaveBeenCalledTimes(2)
    expect(out.source).toBe("ai")
    expect(out.result.scenes.map((s) => s.location)).toEqual(["DINER", "HIGHWAY"])
    expect(out.result.characters).toEqual(["MAYA", "LEO"])
  })

  it("splits at scene headings without losing blocks", () => {
    const long = {
      type: "doc",
      content: Array.from({ length: 6 }, (_, i) => [
        block("sceneHeading", `INT. ROOM ${i} - DAY`),
        block("action", "x".repeat(30)),
      ]).flat(),
    }
    const chunks = chunkDoc(long, 100) as { content: unknown[] }[]
    expect(chunks.length).toBeGreaterThan(1)
    // every chunk starts on a heading, nothing is lost
    expect(chunks.reduce((n, c) => n + c.content.length, 0)).toBe(12)
    for (const c of chunks) expect((c.content[0] as { attrs: { blockType: string } }).attrs.blockType).toBe("sceneHeading")
  })

  it("keeps a short script in a single chunk", () => {
    expect(chunkDoc(doc)).toHaveLength(1)
  })

  const chunkChars = (c: { content: { content: { text: string }[] }[] }) =>
    c.content.reduce((n, node) => n + node.content.reduce((m, t) => m + t.text.length, 0) + 1, 0)

  it("hard-splits a single oversized scene so no chunk exceeds the limit", () => {
    const huge = {
      type: "doc",
      content: [
        block("sceneHeading", "INT. WAREHOUSE - NIGHT"),
        ...Array.from({ length: 10 }, () => block("action", "y".repeat(40))),
      ],
    }
    const chunks = chunkDoc(huge, 100) as Parameters<typeof chunkChars>[0][]
    expect(chunks.length).toBeGreaterThan(1)
    for (const c of chunks) expect(chunkChars(c)).toBeLessThanOrEqual(100)
    const text = chunks.flatMap((c) => c.content.flatMap((n) => n.content.map((t) => t.text))).join("")
    expect(text).toBe("INT. WAREHOUSE - NIGHT" + "y".repeat(400))
  })

  it("splits a single oversized block by characters", () => {
    const one = { type: "doc", content: [block("sceneHeading", "INT. A - DAY"), block("action", "z".repeat(1000))] }
    const chunks = chunkDoc(one, 100) as Parameters<typeof chunkChars>[0][]
    for (const c of chunks) expect(chunkChars(c)).toBeLessThanOrEqual(100)
    const zs = chunks.flatMap((c) => c.content.flatMap((n) => n.content.map((t) => t.text))).join("").replace("INT. A - DAY", "")
    expect(zs).toBe("z".repeat(1000))
  })
})

describe("cost caps", () => {
  it("falls back to rules with too_long when the script exceeds MAX_SCRIPT_CHARS", async () => {
    const long = {
      type: "doc",
      content: [block("sceneHeading", "INT. A - DAY"), block("action", "q".repeat(MAX_SCRIPT_CHARS + 1))],
    }
    const out = await aiBreakdownScript(long)
    expect(out.source).toBe("rules")
    expect(out.fallbackReason).toBe("too_long")
    expect(create).not.toHaveBeenCalled()
  })

  it("never sends a chunk larger than MAX_CHUNK_CHARS of screenplay", async () => {
    // one 100k-char scene: previously sent as a single oversized request
    const oneScene = {
      type: "doc",
      content: [
        block("sceneHeading", "INT. DINER - NIGHT"),
        ...Array.from({ length: 50 }, () => block("action", "w".repeat(2_000))),
      ],
    }
    create.mockResolvedValue(toolResponse({ scenes: [validScenes[0]] }))
    const out = await aiBreakdownScript(oneScene)
    expect(out.source).toBe("ai")
    expect(create.mock.calls.length).toBeGreaterThan(1)
    expect(create.mock.calls.length).toBeLessThanOrEqual(MAX_CHUNKS)
    for (const [params] of create.mock.calls) {
      const text = (params as { messages: { content: { text: string }[] }[] }).messages[0]!.content[0]!.text
      const screenplay = text.slice(text.indexOf("<screenplay>"), text.indexOf("</screenplay>"))
      expect(screenplay.replace(/\s/g, "").length).toBeLessThanOrEqual(MAX_CHUNK_CHARS)
    }
  })
})
