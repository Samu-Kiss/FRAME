import { supabaseAdmin } from "./supabase.js"
import { env } from "../env.js"
import { MAX_UPLOAD_BYTES, safePathSegment } from "./upload.js"

let bucketReady = false
let publicBucketReady = false

// Private bucket: generated exports (signed URLs). Public bucket: images
// that render in <img> tags (moodboard, references) — unguessable paths.
const PUBLIC_BUCKET = `${env.STORAGE_BUCKET}-public`

async function ensureBucket() {
  if (bucketReady) return
  const { data } = await supabaseAdmin.storage.getBucket(env.STORAGE_BUCKET)
  if (!data) {
    await supabaseAdmin.storage.createBucket(env.STORAGE_BUCKET, { public: false })
  }
  bucketReady = true
}

async function ensurePublicBucket() {
  if (publicBucketReady) return
  const { data } = await supabaseAdmin.storage.getBucket(PUBLIC_BUCKET)
  if (!data) {
    await supabaseAdmin.storage.createBucket(PUBLIC_BUCKET, {
      public: true,
      fileSizeLimit: MAX_UPLOAD_BYTES,
      // No image/svg+xml: SVGs served inline from a public bucket can
      // execute embedded scripts (stored XSS). Raster formats only.
      allowedMimeTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
    })
  }
  publicBucketReady = true
}

/** Uploads an image to the public bucket and returns its permanent URL. */
export async function uploadPublicImage(params: {
  projectId: string
  scope: string // e.g. "moodboard"
  filename: string
  body: Buffer | Uint8Array
  contentType: string
}): Promise<{ storagePath: string; publicUrl: string }> {
  await ensurePublicBucket()
  // Every segment is sanitised: projectId/scope are validated upstream, but
  // the key must stay inside projects/<id>/ even if a caller slips.
  const storagePath = [
    "projects",
    safePathSegment(params.projectId),
    safePathSegment(params.scope),
    `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safePathSegment(params.filename)}`,
  ].join("/")

  const { error } = await supabaseAdmin.storage
    .from(PUBLIC_BUCKET)
    .upload(storagePath, params.body, { contentType: params.contentType })
  if (error) throw error

  const { data } = supabaseAdmin.storage.from(PUBLIC_BUCKET).getPublicUrl(storagePath)
  return { storagePath, publicUrl: data.publicUrl }
}

/**
 * Uploads a generated export and returns a signed URL (TTL 1h — §2.9).
 * Same code path against Supabase local (dev) and Supabase cloud (prod).
 */
export async function uploadExport(params: {
  projectId: string
  filename: string
  body: Buffer | Uint8Array
  contentType: string
}): Promise<{ storagePath: string; signedUrl: string }> {
  await ensureBucket()
  // Filenames can embed user data (e.g. slate-<shotNumber>.png), so they're
  // slugified; the random suffix makes keys unique, so no upsert is needed
  // and concurrent exports can never overwrite each other.
  const storagePath = [
    "exports",
    safePathSegment(params.projectId),
    `${Date.now()}-${crypto.randomUUID().slice(0, 8)}-${safePathSegment(params.filename, 120, "export")}`,
  ].join("/")

  const { error: uploadError } = await supabaseAdmin.storage
    .from(env.STORAGE_BUCKET)
    .upload(storagePath, params.body, { contentType: params.contentType })
  if (uploadError) throw uploadError

  const { data, error: signError } = await supabaseAdmin.storage
    .from(env.STORAGE_BUCKET)
    .createSignedUrl(storagePath, 3600)
  if (signError || !data) throw signError ?? new Error("Could not sign export URL")

  return { storagePath, signedUrl: data.signedUrl }
}
