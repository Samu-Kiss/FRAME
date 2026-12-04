import { serve } from "@hono/node-server"
import { getConnInfo } from "@hono/node-server/conninfo"
import { Hono, type Context as HonoContext } from "hono"
import { cors } from "hono/cors"
import { trpcServer } from "@hono/trpc-server"
import { prisma } from "@frame/db"
import { appRouter } from "./routers/index.js"
import { createContext, bearerToken } from "./context.js"
import { verifyToken, type AuthUser } from "./lib/supabase.js"
import { uploadPublicImage } from "./lib/storage.js"
import { clientIp, rateLimit, rateLimitKey, trpcPaths, trpcRateLimitBody } from "./lib/rateLimit.js"
import { generalLimiter, expensiveLimiter } from "./lib/limiters.js"
import { RateLimitedError } from "./trpc.js"
import { env } from "./env.js"
import { getExportMode, closeExportQueue } from "./queue/exportQueue.js"
import { startExportWorker } from "./queue/exportWorker.js"

// Raster image types only — kept in sync with the public bucket's
// allowedMimeTypes (lib/storage.ts). SVG is intentionally absent.
const UPLOAD_MIME_ALLOWLIST = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
])

type Env = { Variables: { authUser: AuthUser | null; ip: string } }

const app = new Hono<Env>()

app.use(
  "*",
  cors({
    origin: [env.WEB_ORIGIN, "http://localhost:3000", "http://127.0.0.1:3000"],
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "OPTIONS"],
    exposeHeaders: ["Retry-After", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"],
  })
)

app.get("/health", (c) => c.json({ ok: true, service: "frame-api" }))

// ── Request identity + rate limiting ───────────────────────────
// The Supabase JWT is verified once here and reused by the upload handler
// and the tRPC context, so the limiter can key on the user id without a
// second auth round-trip. Anonymous / invalid tokens fall back to the IP.
for (const path of ["/trpc/*", "/upload"]) {
  app.use(path, async (c, next) => {
    if (c.req.method === "OPTIONS") return next()
    let socketIp: string | undefined
    try {
      socketIp = getConnInfo(c).remote.address
    } catch {
      socketIp = undefined
    }
    c.set("ip", clientIp(c.req.raw.headers, socketIp))
    c.set("authUser", await verifyToken(bearerToken(c.req.raw)))
    await next()
  })
}

const limiterKey = (c: HonoContext<Env>) => rateLimitKey(c.get("authUser")?.id, c.get("ip"))

// General budget: each procedure in a tRPC batch counts as one call. The 429
// body is tRPC-shaped so the web client gets a normal RATE_LIMITED error.
app.use(
  "/trpc/*",
  rateLimit({
    limiter: generalLimiter,
    enabled: env.RATE_LIMIT_ENABLED,
    key: limiterKey,
    cost: (c) => Math.max(1, trpcPaths(c.req.path).length),
    body: (c) => trpcRateLimitBody(trpcPaths(c.req.path), c.req.query("batch") !== undefined),
  })
)
// Uploads count against the general budget and their own strict bucket.
app.use("/upload", rateLimit({ limiter: generalLimiter, enabled: env.RATE_LIMIT_ENABLED, key: limiterKey }))
app.use(
  "/upload",
  rateLimit({
    limiter: expensiveLimiter,
    enabled: env.RATE_LIMIT_ENABLED,
    key: (c) => `${limiterKey(c)}:upload`,
  })
)

// Image upload (moodboard / references) — multipart, membership-gated.
// tRPC stays JSON-only; this is the one binary endpoint (§6.3).
app.post("/upload", async (c) => {
  const user = c.get("authUser")
  if (!user) return c.json({ error: "UNAUTHORIZED" }, 401)

  const form = await c.req.formData()
  const projectId = form.get("projectId")
  const scope = form.get("scope") ?? "moodboard"
  const file = form.get("file")
  if (typeof projectId !== "string" || !(file instanceof File)) {
    return c.json({ error: "BAD_REQUEST" }, 400)
  }
  // Raster-only allowlist. SVG is deliberately excluded: it can carry
  // <script>, and the public bucket serves files inline, so an SVG opened
  // directly would execute JS in the storage origin (stored XSS).
  if (!UPLOAD_MIME_ALLOWLIST.has(file.type)) return c.json({ error: "IMAGES_ONLY" }, 400)

  const membership = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: user.id } },
  })
  if (!membership) return c.json({ error: "FORBIDDEN" }, 403)

  const body = Buffer.from(await file.arrayBuffer())
  const { storagePath, publicUrl } = await uploadPublicImage({
    projectId,
    scope: String(scope),
    filename: file.name,
    body,
    contentType: file.type,
  })
  const asset = await prisma.asset.create({
    data: {
      projectId,
      filename: file.name,
      mimeType: file.type,
      size: body.length,
      storagePath,
      publicUrl,
      uploadedById: user.id,
    },
  })
  return c.json({ assetId: asset.id, publicUrl })
})

app.use(
  "/trpc/*",
  trpcServer({
    router: appRouter,
    createContext: (opts, c) =>
      createContext(opts.req, { user: c.get("authUser") as AuthUser | null, ip: c.get("ip") as string }),
    // Expensive-procedure limits (trpc.ts) throw TOO_MANY_REQUESTS; surface
    // Retry-After so clients can back off.
    responseMeta({ errors }) {
      const limited = errors.find((e) => e.cause instanceof RateLimitedError)
      if (!limited) return {}
      const retryAfterSec = (limited.cause as RateLimitedError).retryAfterSec
      return { headers: { "Retry-After": String(retryAfterSec) } }
    },
  })
)

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`FRAME API listening on http://localhost:${info.port}`)
})

// Export queue (§2.14): with REDIS_URL set, run the BullMQ worker in this
// process unless it's deployed separately (EXPORT_WORKER_INLINE=false).
// Nothing connects to Redis in sync mode.
if (getExportMode() === "queued") {
  if (env.EXPORT_WORKER_INLINE) {
    const worker = startExportWorker()
    console.log("Export queue: enabled (inline worker)")
    const shutdown = async () => {
      await Promise.allSettled([worker.close(), closeExportQueue()])
      process.exit(0)
    }
    process.once("SIGINT", () => void shutdown())
    process.once("SIGTERM", () => void shutdown())
  } else {
    console.log("Export queue: enabled (external worker)")
  }
} else {
  console.log("Export queue: disabled (REDIS_URL unset) — exports render synchronously")
}
