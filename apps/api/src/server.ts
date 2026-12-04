import { serve } from "@hono/node-server"
import { getConnInfo } from "@hono/node-server/conninfo"
import { Hono, type Context as HonoContext } from "hono"
import { cors } from "hono/cors"
import { bodyLimit } from "hono/body-limit"
import { trpcServer } from "@hono/trpc-server"
import { prisma } from "@frame/db"
import { appRouter } from "./routers/index.js"
import { createContext, bearerToken } from "./context.js"
import { verifyToken, type AuthUser } from "./lib/supabase.js"
import { uploadPublicImage } from "./lib/storage.js"
import {
  MAX_UPLOAD_BYTES, SNIFF_BYTES, checkStorageQuota, findMembership, parseUploadScope, sniffImageType,
} from "./lib/upload.js"
import {
  PAYLOAD_TOO_LARGE, clientIp, rateLimit, rateLimitKey, trpcPaths, trpcPayloadTooLargeBody, trpcRateLimitBody,
} from "./lib/rateLimit.js"
import { generalLimiter, expensiveLimiter, ipLimiter } from "./lib/limiters.js"
import { installLifecycle, type ShutdownStep } from "./lib/lifecycle.js"
import { RateLimitedError } from "./trpc.js"
import { env } from "./env.js"
import { getExportMode, closeExportQueue } from "./queue/exportQueue.js"
import { startExportWorker } from "./queue/exportWorker.js"

/** tRPC request bodies: large enough for a feature-length script doc (validators cap it at 4M chars). */
const TRPC_BODY_LIMIT = 5 * 1024 * 1024
/** Multipart overhead allowance on top of the per-file cap. */
const UPLOAD_BODY_LIMIT = MAX_UPLOAD_BYTES + 64 * 1024

type Env = { Variables: { authUser: AuthUser | null; ip: string } }

const app = new Hono<Env>()

app.use(
  "*",
  cors({
    // WEB_ORIGIN (+ localhost dev servers outside production) — see env.ts.
    origin: env.CORS_ORIGINS,
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "OPTIONS"],
    exposeHeaders: ["Retry-After", "RateLimit-Limit", "RateLimit-Remaining", "RateLimit-Reset"],
  })
)

app.get("/health", (c) => c.json({ ok: true, service: "frame-api" }))

// ── Body size limits (before any auth work) ───────────────────
// Rejects on Content-Length up front and aborts streamed bodies past the cap.
app.use(
  "/trpc/*",
  bodyLimit({
    maxSize: TRPC_BODY_LIMIT,
    onError: (c) => c.json(trpcPayloadTooLargeBody(trpcPaths(c.req.path), c.req.query("batch") !== undefined), 413),
  })
)
app.use(
  "/upload",
  bodyLimit({
    maxSize: UPLOAD_BODY_LIMIT,
    onError: (c) => c.json({ error: PAYLOAD_TOO_LARGE, maxBytes: MAX_UPLOAD_BYTES }, 413),
  })
)

// ── Request identity + rate limiting ───────────────────────────
// 1. Resolve the client IP (TRUST_PROXY / TRUST_PROXY_HOPS — never the
//    client-controlled left-most X-Forwarded-For hop).
// 2. Cheap per-IP budget BEFORE token verification, so floods of bogus
//    tokens can't hammer Supabase GoTrue.
// 3. Verify the Supabase JWT once (cached — lib/authCache.ts) and reuse it in
//    the upload handler and tRPC context; limiters key on the user id.
for (const path of ["/trpc/*", "/upload"]) {
  app.use(path, async (c, next) => {
    if (c.req.method === "OPTIONS") return next()
    let socketIp: string | undefined
    try {
      socketIp = getConnInfo(c).remote.address
    } catch {
      socketIp = undefined
    }
    c.set("ip", clientIp(c.req.raw.headers, socketIp, { hops: env.TRUST_PROXY_HOPS, mode: env.TRUST_PROXY }))
    await next()
  })
  app.use(
    path,
    rateLimit({
      limiter: ipLimiter,
      enabled: env.RATE_LIMIT_ENABLED,
      key: (c) => `ip:${c.get("ip") as string}`,
      body: (c) =>
        c.req.path.startsWith("/trpc/")
          ? trpcRateLimitBody(trpcPaths(c.req.path), c.req.query("batch") !== undefined)
          : { error: "RATE_LIMITED" },
    })
  )
  app.use(path, async (c, next) => {
    if (c.req.method === "OPTIONS") return next()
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
  const scope = parseUploadScope(form.get("scope"))
  const file = form.get("file")
  if (typeof projectId !== "string" || !projectId || !(file instanceof File)) {
    return c.json({ error: "BAD_REQUEST" }, 400)
  }
  if (!scope) return c.json({ error: "INVALID_SCOPE" }, 400)
  if (file.size > MAX_UPLOAD_BYTES) return c.json({ error: PAYLOAD_TOO_LARGE, maxBytes: MAX_UPLOAD_BYTES }, 413)
  if (file.size === 0) return c.json({ error: "BAD_REQUEST" }, 400)

  // Raster-only allowlist, decided from the file's magic bytes — the
  // client-declared MIME is ignored. SVG is deliberately excluded: it can
  // carry <script>, and the public bucket serves files inline (stored XSS).
  const mimeType = sniffImageType(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()))
  if (!mimeType) return c.json({ error: "IMAGES_ONLY" }, 400)

  const membership = await findMembership(prisma, projectId, user.id)
  if (!membership) return c.json({ error: "FORBIDDEN" }, 403)

  // Plan storage quota (§2.13) — the project owner's plan, summed across
  // every project they own.
  const quota = await checkStorageQuota(prisma, projectId, file.size)
  if (!quota.allowed) return c.json({ error: "PLAN_LIMIT_EXCEEDED:storage" }, 403)

  const body = Buffer.from(await file.arrayBuffer())
  const { storagePath, publicUrl } = await uploadPublicImage({
    projectId,
    scope,
    filename: file.name,
    body,
    contentType: mimeType,
  })
  const asset = await prisma.asset.create({
    data: {
      projectId,
      filename: file.name.slice(0, 255),
      mimeType,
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

const server = serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`FRAME API listening on http://localhost:${info.port}`)
})

// Export queue (§2.14): with REDIS_URL set, run the BullMQ worker in this
// process unless it's deployed separately (EXPORT_WORKER_INLINE=false).
// Nothing connects to Redis in sync mode.
let inlineWorker: ReturnType<typeof startExportWorker> | null = null
if (getExportMode() === "queued") {
  if (env.EXPORT_WORKER_INLINE) {
    inlineWorker = startExportWorker()
    console.log("Export queue: enabled (inline worker)")
  } else {
    console.log("Export queue: enabled (external worker)")
  }
} else {
  console.log("Export queue: disabled (REDIS_URL unset) — exports render synchronously")
}

installLifecycle({
  name: "api",
  steps: () => {
    const steps: ShutdownStep[] = [
      {
        name: "HTTP server",
        close: () =>
          new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()))
            // Idle keep-alive sockets would otherwise hold close() open.
            if ("closeIdleConnections" in server) server.closeIdleConnections()
          }),
      },
    ]
    if (inlineWorker) {
      const w = inlineWorker
      steps.push({ name: "BullMQ worker", close: () => w.close() })
    }
    steps.push({ name: "export queue", close: () => closeExportQueue() })
    steps.push({ name: "prisma", close: () => prisma.$disconnect() })
    return steps
  },
})
