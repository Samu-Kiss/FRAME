"use client"

import { useEffect, useRef } from "react"
import type { RealtimeChannel, RealtimePostgresChangesPayload } from "@supabase/supabase-js"
import { supabase } from "@/lib/supabase"
import { trpc } from "@/lib/trpc"

// Live DB sync over Supabase Realtime `postgres_changes`.
//
// The API stays the only writer; these subscriptions just tell the client
// *that* something changed so it can refetch through tRPC (which re-applies
// the API's permission checks). Row visibility is enforced server-side by
// the RLS policies in the `rls_and_realtime` migration — Realtime only
// delivers INSERT/UPDATE rows the subscriber can SELECT.
//
// Caveat: Realtime cannot filter (or RLS-check) DELETE events — they carry
// only the primary key and reach every subscriber of the table. So there
// are NO DELETE listeners here: every model the UI live-syncs is tracked
// by the changelog (packages/db/src/index.ts), and its ChangeEntry INSERT —
// filtered by projectId, carrying entityType — is the signal for deletes,
// for ScheduleBlock (no projectId column), and for child/junction rows
// (CrewCall, ShotProp, MoodboardItem...), which log as an UPDATE of their
// parent entity.

type Utils = ReturnType<typeof trpc.useUtils>
type Invalidator = (utils: Utils) => Promise<unknown>

/** Which tRPC query families depend on each DB table (Prisma model name). */
const INVALIDATORS: Record<string, Invalidator> = {
  Project: (u) => u.project.invalidate(),
  ProjectMember: (u) => u.project.invalidate(),
  Act: (u) => Promise.all([u.structure.invalidate(), u.project.dashboard.invalidate(), u.productionDay.invalidate()]),
  Scene: (u) =>
    Promise.all([
      u.structure.invalidate(), u.project.dashboard.invalidate(), u.slate.invalidate(), u.stylings.invalidate(),
      u.productionDay.invalidate(), u.moodboard.invalidate(),
    ]),
  Shot: (u) =>
    Promise.all([u.structure.invalidate(), u.project.dashboard.invalidate(), u.slate.invalidate(), u.productionDay.invalidate()]),
  Task: (u) => Promise.all([u.tasks.invalidate(), u.persons.invalidate(), u.project.dashboard.invalidate()]),
  Person: (u) =>
    Promise.all([
      u.persons.invalidate(), u.tasks.invalidate(), u.stylings.invalidate(), u.project.dashboard.invalidate(),
      u.productionDay.invalidate(),
    ]),
  // Weather is NOT refetched on every Location edit — only when the
  // ChangeEntry says coordinates/address changed (see WEATHER_FIELDS).
  Location: (u) => Promise.all([u.locations.invalidate(), u.structure.invalidate(), u.productionDay.invalidate()]),
  Weather: (u) => u.weather.invalidate(),
  Prop: (u) => Promise.all([u.props.invalidate(), u.structure.invalidate()]),
  Equipment: (u) => Promise.all([u.equipment.invalidate(), u.structure.invalidate()]),
  Styling: (u) => Promise.all([u.stylings.invalidate(), u.structure.invalidate()]),
  MoodboardBoard: (u) => u.moodboard.invalidate(),
  ProductionDay: (u) => Promise.all([u.productionDay.invalidate(), u.project.dashboard.invalidate()]),
  ScheduleBlock: (u) => u.productionDay.invalidate(),
  Comment: (u) => u.comments.invalidate(),
  BudgetItem: (u) => u.budget.invalidate(),
  ChangeEntry: (u) => u.changelog.invalidate(),
}

/** Tables published for realtime that carry a `projectId` column. */
const PROJECT_TABLES = [
  "Act", "Scene", "Shot", "Task", "Person", "Location", "Prop", "Equipment",
  "Styling", "ProductionDay", "Comment", "BudgetItem",
] as const

/** Location columns the weather forecast depends on. */
const WEATHER_FIELDS = new Set(["/coordinates", "/address"])

interface ChangeEntryRow {
  entityType?: string
  action?: string
  diff?: { path?: string }[] | null
}

/** Weather only needs a refetch when a location appears/disappears or moves. */
export function affectsWeather(row: ChangeEntryRow): boolean {
  if (row.entityType !== "Location") return false
  if (row.action !== "UPDATED") return true
  return Array.isArray(row.diff) && row.diff.some((op) => !!op.path && WEATHER_FIELDS.has(op.path))
}

const DEBOUNCE_MS = 250

/**
 * Collects table names and flushes the matching invalidations once per
 * burst — a single API mutation often touches several rows/tables.
 */
function createInvalidationQueue(getUtils: () => Utils) {
  const pending = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    push(table: string) {
      if (!INVALIDATORS[table]) return
      pending.add(table)
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        const utils = getUtils()
        const tables = [...pending]
        pending.clear()
        for (const t of tables) void INVALIDATORS[t]?.(utils)
      }, DEBOUNCE_MS)
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
      pending.clear()
    },
  }
}

/**
 * Subscribes to the project's tables and invalidates the matching tRPC
 * queries whenever a collaborator changes something. Mount once per
 * project (the project layout does). Channel is torn down on unmount or
 * when the project changes.
 */
export function useProjectLiveSync(projectId: string) {
  const utils = trpc.useUtils()
  const utilsRef = useRef(utils)
  utilsRef.current = utils
  const me = trpc.me.useQuery()
  const userId = me.data?.id

  useEffect(() => {
    if (!userId || !projectId) return
    const sb = supabase()
    const queue = createInvalidationQueue(() => utilsRef.current)
    const filter = `projectId=eq.${projectId}`
    const channel: RealtimeChannel = sb.channel(`db:project:${projectId}`)

    for (const table of PROJECT_TABLES) {
      channel.on("postgres_changes", { event: "INSERT", schema: "public", table, filter }, () => queue.push(table))
      channel.on("postgres_changes", { event: "UPDATE", schema: "public", table, filter }, () => queue.push(table))
    }

    // Changelog feed: one row per tracked mutation (incl. deletes, schedule
    // blocks and child/junction edits) with the affected model in entityType.
    channel.on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "ChangeEntry", filter },
      (payload: RealtimePostgresChangesPayload<ChangeEntryRow>) => {
        queue.push("ChangeEntry")
        const row: ChangeEntryRow = "entityType" in payload.new ? payload.new : {}
        if (row.entityType) queue.push(row.entityType)
        if (affectsWeather(row)) queue.push("Weather")
      }
    )

    channel.subscribe((status, err) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        // Non-fatal: the app keeps working on its normal fetch/refetch
        // behaviour; supabase-js retries the join on its own.
        console.warn(`[live-sync] ${status}`, err?.message ?? "")
      }
    })

    return () => {
      queue.cancel()
      sb.removeChannel(channel)
    }
  }, [projectId, userId])
}

/**
 * Invalidates the notifications inbox when a notification addressed to the
 * current user is created or updated (e.g. marked read in another tab).
 * RLS restricts delivery to the recipient; the filter just narrows it
 * server-side.
 */
export function useNotificationsLiveSync() {
  const utils = trpc.useUtils()
  const utilsRef = useRef(utils)
  utilsRef.current = utils
  const me = trpc.me.useQuery()
  const userId = me.data?.id

  useEffect(() => {
    if (!userId) return
    const sb = supabase()
    let timer: ReturnType<typeof setTimeout> | null = null
    const invalidate = () => {
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        void utilsRef.current.notifications.list.invalidate()
      }, DEBOUNCE_MS)
    }
    const filter = `userId=eq.${userId}`
    const channel: RealtimeChannel = sb
      .channel(`db:notifications:${userId}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "Notification", filter }, invalidate)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "Notification", filter }, invalidate)
      .subscribe((status, err) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn(`[live-sync] notifications ${status}`, err?.message ?? "")
        }
      })

    return () => {
      if (timer) clearTimeout(timer)
      sb.removeChannel(channel)
    }
  }, [userId])
}
