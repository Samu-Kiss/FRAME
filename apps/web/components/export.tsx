"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"

const POLL_MS = 1500
/** Polling slows down (not stops) while the tab is hidden. */
const HIDDEN_POLL_MS = 10_000
/** Give up client-side after this long; the API's sweeper fails stale rows at 15 min. */
export const EXPORT_CLIENT_DEADLINE_MS = 10 * 60_000

/** True while the document is visible (SSR-safe). */
function usePageVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden")
  useEffect(() => {
    const onChange = () => setVisible(document.visibilityState !== "hidden")
    document.addEventListener("visibilitychange", onChange)
    return () => document.removeEventListener("visibilitychange", onChange)
  }, [])
  return visible
}

/** Poll interval for a job, or false to stop. Pure — exported for tests. */
export function exportPollInterval(state: string | undefined, startedAt: number, now: number, visible: boolean): number | false {
  if (state === "completed" || state === "failed") return false
  if (now - startedAt > EXPORT_CLIENT_DEADLINE_MS) return false
  return visible ? POLL_MS : HIDDEN_POLL_MS
}

/**
 * Wraps `exports.request` for both API modes (§2.14):
 * - sync (no Redis): the response carries `url` → open it right away.
 * - queued (BullMQ): the response carries only `jobId` → poll `exports.status`
 *   every 1.5s (10s while the tab is hidden), expose progress, then open the
 *   file (or report the error). Gives up after EXPORT_CLIENT_DEADLINE_MS.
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
  const [jobStartedAt, setJobStartedAt] = useState(0)
  const visible = usePageVisible()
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
        setJobStartedAt(Date.now())
        void utils.exports.list.invalidate({ projectId })
      }
    },
    onError: (e) => fail(parseApiError(e)),
  })

  const status = trpc.exports.status.useQuery(
    { projectId, jobId: jobId ?? "" },
    {
      enabled: jobId !== null,
      refetchInterval: (query) => exportPollInterval(query.state.data?.state, jobStartedAt, Date.now(), visible),
      refetchIntervalInBackground: true, // slowed via `visible`, not stopped: the job keeps running server-side
      refetchOnWindowFocus: false,
      gcTime: 0,
      retry: 2,
    },
  )

  // Client deadline: stop polling and report a timeout even if the server
  // never reaches a terminal state.
  useEffect(() => {
    if (!jobId) return
    const remaining = jobStartedAt + EXPORT_CLIENT_DEADLINE_MS - Date.now()
    const timer = setTimeout(() => {
      setJobId(null)
      fail(parseApiError(new Error("EXPORT_TIMED_OUT")))
    }, Math.max(0, remaining))
    return () => clearTimeout(timer)
  }, [jobId, jobStartedAt, fail])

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
