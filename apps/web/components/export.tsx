"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { trpc, type RouterInputs } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import { useI18n } from "@/lib/i18n"

const POLL_MS = 1500
/** Polling slows down (not stops) while the tab is hidden. */
const HIDDEN_POLL_MS = 10_000
/** Give up client-side after this long; the API's sweeper fails stale rows at 15 min. */
export const EXPORT_CLIENT_DEADLINE_MS = 10 * 60_000

/** Poll interval for a job, or false to stop. Pure — exported for tests. */
export function exportPollInterval(state: string | undefined, startedAt: number, now: number, visible: boolean): number | false {
  if (state === "completed" || state === "failed") return false
  if (now - startedAt > EXPORT_CLIENT_DEADLINE_MS) return false
  return visible ? POLL_MS : HIDDEN_POLL_MS
}

export type ExportInput = RouterInputs["exports"]["request"]

export interface ExportJobState {
  input: ExportInput
  pending: boolean
  /** null when not polling a queued job; 0–100 while queued/rendering. */
  progress: number | null
  /** Translated failure message, when the job failed. */
  error: string | null
  /** Set when the finished file couldn't be opened automatically (popup blocked). */
  readyUrl: string | null
}

/**
 * Runs any number of exports at once, each tracked under a caller-chosen key
 * (e.g. `"SHOT_LIST:csv"`). Handles both API modes (§2.14):
 * - sync (no Redis): the response carries `url` → open it right away.
 * - queued (BullMQ): the response carries only `jobId` → poll `exports.status`
 *   every 1.5s (10s while the tab is hidden), expose progress, then open the
 *   file (or report the error). Gives up after EXPORT_CLIENT_DEADLINE_MS.
 */
export function useExportJobs({
  projectId,
  onError,
  onDone,
}: {
  projectId: string
  onError?: (message: string, key: string) => void
  onDone?: (url: string, key: string) => void
}) {
  const utils = trpc.useUtils()
  const [jobs, setJobs] = useState<Record<string, ExportJobState>>({})
  const callbacks = useRef({ onError, onDone })
  callbacks.current = { onError, onDone }
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    const map = timers.current
    return () => {
      alive.current = false
      map.forEach((t) => clearTimeout(t))
      map.clear()
    }
  }, [])

  const patch = useCallback((key: string, p: Partial<ExportJobState>) => {
    if (!alive.current) return
    setJobs((prev) => (prev[key] ? { ...prev, [key]: { ...prev[key]!, ...p } } : prev))
  }, [])

  const deliver = useCallback(
    (key: string, url: string) => {
      // After a long poll the browser may treat this as an unsolicited popup —
      // keep a clickable link around if it gets blocked.
      const win = window.open(url, "_blank")
      patch(key, { pending: false, progress: null, error: null, readyUrl: win ? null : url })
      void utils.exports.list.invalidate({ projectId })
      callbacks.current.onDone?.(url, key)
    },
    [utils, projectId, patch],
  )

  const fail = useCallback(
    (key: string, error: unknown) => {
      const message = parseApiError(error)
      patch(key, { pending: false, progress: null, error: message })
      void utils.exports.list.invalidate({ projectId })
      callbacks.current.onError?.(message, key)
    },
    [utils, projectId, patch],
  )

  const poll = useCallback(
    (key: string, jobId: string, startedAt: number) => {
      const tick = async () => {
        timers.current.delete(key)
        if (!alive.current) return
        let state: string | undefined
        try {
          const s = await utils.client.exports.status.query({ projectId, jobId })
          if (!alive.current) return
          state = s.state
          if (s.state === "completed" && "url" in s && s.url) return deliver(key, s.url)
          if (s.state === "completed") {
            // finished, but this user can't open the file — just refresh the list
            patch(key, { pending: false, progress: null })
            void utils.exports.list.invalidate({ projectId })
            return
          }
          if (s.state === "failed") return fail(key, new Error(("error" in s && s.error) || "EXPORT_FAILED"))
          patch(key, { progress: s.progress ?? 0 })
        } catch (e) {
          return fail(key, e)
        }
        const visible = document.visibilityState !== "hidden"
        const next = exportPollInterval(state, startedAt, Date.now(), visible)
        if (next === false) return fail(key, new Error("EXPORT_TIMED_OUT"))
        timers.current.set(key, setTimeout(tick, next))
      }
      timers.current.set(key, setTimeout(tick, POLL_MS))
    },
    [utils, projectId, deliver, fail, patch],
  )

  const start = useCallback(
    (key: string, input: ExportInput) => {
      const t = timers.current.get(key)
      if (t) clearTimeout(t)
      setJobs((prev) => ({ ...prev, [key]: { input, pending: true, progress: null, error: null, readyUrl: null } }))
      utils.client.exports.request
        .mutate(input)
        .then((r) => {
          if (r.url) {
            deliver(key, r.url)
          } else {
            patch(key, { progress: 0 })
            void utils.exports.list.invalidate({ projectId })
            poll(key, r.jobId, Date.now())
          }
        })
        .catch((e: unknown) => fail(key, e))
    },
    [utils, projectId, deliver, fail, patch, poll],
  )

  const clear = useCallback((key: string) => {
    setJobs((prev) => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, [])

  const anyPending = useMemo(() => Object.values(jobs).some((j) => j.pending), [jobs])

  return { jobs, start, clear, anyPending }
}

/**
 * Single-export convenience wrapper around useExportJobs (one button / one
 * job at a time). `isPending` stays true for the whole lifecycle.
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
  const { jobs, start, clear } = useExportJobs({
    projectId,
    onError: (m) => onError?.(m),
    onDone: (u) => onDone?.(u),
  })
  const job = jobs.default
  return {
    mutate: (input: ExportInput) => start("default", input),
    variables: job?.input,
    isPending: job?.pending ?? false,
    progress: job?.pending ? job.progress : null,
    readyUrl: job?.readyUrl ?? null,
    dismissReady: () => clear("default"),
  }
}

/** "Generating… 40%" while a queued export runs; plain label in sync mode. */
export function exportPendingLabel(label: string, progress: number | null): string {
  return progress === null ? label : `${label} ${progress}%`
}

/** Screen-reader announcement of a running export's progress. */
export function ExportProgress({ label, progress }: { label: string; progress: number | null }) {
  return (
    <span role="status" aria-live="polite" className="sr-only">
      {exportPendingLabel(label, progress)}
    </span>
  )
}

/** Fallback link when the browser blocked opening the finished export. */
export function ExportReadyNote({ url, onDismiss }: { url: string | null; onDismiss: () => void }) {
  const { t } = useI18n()
  if (!url) return null
  return (
    <p
      role="status"
      className="mb-3 flex items-center gap-2 rounded-[3px] border border-smpte-green/40 bg-smpte-green/10 px-3 py-2 text-xs text-smpte-green"
    >
      {t("export.ready")}
      <a href={url} target="_blank" rel="noreferrer" className="font-semibold underline" onClick={onDismiss}>
        {t("export.openFile")}
      </a>
      <button
        type="button"
        onClick={onDismiss}
        className="ml-auto cursor-pointer text-[10px] uppercase tracking-wider text-muted hover:text-text"
      >
        {t("export.dismiss")}
      </button>
    </p>
  )
}
