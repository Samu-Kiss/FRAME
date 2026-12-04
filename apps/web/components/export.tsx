"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"

const POLL_MS = 1500

/**
 * Wraps `exports.request` for both API modes (§2.14):
 * - sync (no Redis): the response carries `url` → open it right away.
 * - queued (BullMQ): the response carries only `jobId` → poll `exports.status`
 *   every 1.5s, expose progress, then open the file (or report the error).
 *
 * `isPending` stays true for the whole lifecycle, so buttons can keep using it.
 */
export function useExport({
  projectId,
  onError,
  onDone,
}: {
  projectId: string
  onError?: (message: string) => void
  onDone?: (url: string) => void
}) {
  const utils = trpc.useUtils()
  const [jobId, setJobId] = useState<string | null>(null)
  const [readyUrl, setReadyUrl] = useState<string | null>(null)
  const callbacks = useRef({ onError, onDone })
  callbacks.current = { onError, onDone }

  const deliver = useCallback(
    (url: string) => {
      // After a long poll the browser may treat this as an unsolicited popup —
      // keep a clickable link around if it gets blocked.
      const win = window.open(url, "_blank")
      if (!win) setReadyUrl(url)
      void utils.exports.list.invalidate({ projectId })
      callbacks.current.onDone?.(url)
    },
    [utils, projectId],
  )

  const fail = useCallback(
    (message: string) => {
      void utils.exports.list.invalidate({ projectId })
      callbacks.current.onError?.(message)
    },
    [utils, projectId],
  )

  const mutation = trpc.exports.request.useMutation({
    onSuccess: (r) => {
      if (r.url) {
        deliver(r.url)
      } else {
        setJobId(r.jobId)
        void utils.exports.list.invalidate({ projectId })
      }
    },
    onError: (e) => fail(parseApiError(e)),
  })

  const status = trpc.exports.status.useQuery(
    { projectId, jobId: jobId ?? "" },
    {
      enabled: jobId !== null,
      refetchInterval: (query) => {
        const s = query.state.data?.state
        return s === "completed" || s === "failed" ? false : POLL_MS
      },
      refetchIntervalInBackground: true,
      refetchOnWindowFocus: false,
      gcTime: 0,
      retry: 2,
    },
  )

  useEffect(() => {
    if (!jobId) return
    const data = status.data
    if (data?.state === "completed" && data.url) {
      setJobId(null)
      deliver(data.url)
    } else if (data?.state === "failed") {
      setJobId(null)
      fail(parseApiError(new Error(data.error ?? "EXPORT_FAILED")))
    } else if (status.error) {
      setJobId(null)
      fail(parseApiError(status.error))
    }
  }, [jobId, status.data, status.error, deliver, fail])

  const mutate: typeof mutation.mutate = (...args) => {
    setReadyUrl(null)
    mutation.mutate(...args)
  }

  return {
    mutate,
    variables: mutation.variables,
    isPending: mutation.isPending || jobId !== null,
    /** null when not polling a queued job; 0–100 while queued/rendering. */
    progress: jobId !== null ? (status.data?.progress ?? 0) : null,
    queueState: jobId !== null ? (status.data?.state ?? "queued") : null,
    /** Set when the finished file couldn't be opened automatically (popup blocked). */
    readyUrl,
    dismissReady: () => setReadyUrl(null),
  }
}

/** "Generating… 40%" while a queued export runs; plain label in sync mode. */
export function exportPendingLabel(label: string, progress: number | null): string {
  return progress === null ? label : `${label} ${progress}%`
}

/** Fallback link when the browser blocked opening the finished export. */
export function ExportReadyNote({ url, onDismiss }: { url: string | null; onDismiss: () => void }) {
  if (!url) return null
  return (
    <p className="mb-3 flex items-center gap-2 rounded-[3px] border border-smpte-green/40 bg-smpte-green/10 px-3 py-2 text-xs text-smpte-green">
      Export ready —
      <a href={url} target="_blank" rel="noreferrer" className="font-semibold underline" onClick={onDismiss}>
        open file
      </a>
      <button onClick={onDismiss} className="ml-auto cursor-pointer text-[10px] uppercase tracking-wider text-muted hover:text-text">
        dismiss
      </button>
    </p>
  )
}
