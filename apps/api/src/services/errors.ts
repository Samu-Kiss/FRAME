import { TRPCError } from "@trpc/server"

type TRPC_ERROR_CODE_KEY = ConstructorParameters<typeof TRPCError>[0]["code"]

/**
 * Transport-agnostic error thrown by the service layer (exports, slate,
 * PDF generation...). Services must not depend on tRPC: they run inside
 * request handlers *and* in the BullMQ worker.
 *
 * - `code` is the machine-readable message the web app already parses
 *   ("ENTITY_NOT_FOUND:shot", "PNG_RENDERER_UNAVAILABLE", ...).
 * - `permanent` marks conditions that can never succeed on retry (missing
 *   entity, bad input, renderer not installed). The export worker does not
 *   retry those; transient failures (storage hiccup, Chrome crash) are
 *   retried with backoff.
 */
export class DomainError extends Error {
  override readonly name = "DomainError"
  readonly code: string
  readonly permanent: boolean
  readonly trpcCode: TRPC_ERROR_CODE_KEY

  constructor(code: string, opts: { permanent?: boolean; trpcCode?: TRPC_ERROR_CODE_KEY; detail?: string } = {}) {
    super(opts.detail ? `${code}: ${opts.detail}` : code)
    this.code = code
    this.permanent = opts.permanent ?? false
    this.trpcCode = opts.trpcCode ?? defaultTrpcCode(code, this.permanent)
  }
}

function defaultTrpcCode(code: string, permanent: boolean): TRPC_ERROR_CODE_KEY {
  if (code.startsWith("ENTITY_NOT_FOUND")) return "NOT_FOUND"
  return permanent ? "BAD_REQUEST" : "INTERNAL_SERVER_ERROR"
}

/** Shorthand for the most common permanent error. */
export const notFound = (entity: string) => new DomainError(`ENTITY_NOT_FOUND:${entity}`, { permanent: true })

export function isDomainError(err: unknown): err is DomainError {
  return err instanceof DomainError
}

/** True when retrying can never help (DomainError.permanent, or a TRPCError validation failure). */
export function isPermanentError(err: unknown): boolean {
  if (err instanceof DomainError) return err.permanent
  return err instanceof TRPCError
}

/** Maps a service error to the tRPC error the client sees. Non-domain errors pass through untouched. */
export function toTRPCError(err: unknown): unknown {
  if (err instanceof DomainError) {
    return new TRPCError({ code: err.trpcCode, message: err.message, cause: err })
  }
  return err
}
