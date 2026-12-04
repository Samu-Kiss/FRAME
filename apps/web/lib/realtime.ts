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
// only the primary key and reach every subscriber of the table. Deletes of
// changelog-tracked models are therefore picked up via the ChangeEntry
// INSERT (filtered by project, carries entityType); the few untracked
// tables also get an unfiltered DELETE listener that just invalidates.

type Utils = ReturnType<typeof trpc.useUtils>
type Invalidator = (utils: Utils) => Promise<unknown>

/** Which tRPC query families depend on each DB table (Prisma model name). */
const INVALIDATORS: Record<string, Invalidator> = {
  Project: (u) => u.project.invalidate(),
  ProjectMember: (u) => u.project.invalidate(),
  Act: (u) => Promise.all([u.structure.invalidate(), u.project.dashboard.invalidate()]),
  Scene: (u) =>
    Promise.all([u.structure.invalidate(), u.project.dashboard.invalidate(), u.slate.invalidate(), u.stylings.invalidate()]),
  Shot: (u) =>
    Promise.all([u.structure.invalidate(), u.project.dashboard.invalidate(), u.slate.invalidate(), u.productionDay.invalidate()]),
  Task: (u) => Promise.all([u.tasks.invalidate(), u.persons.invalidate(), u.project.dashboard.invalidate()]),
  Person: (u) =>
    Promise.all([u.persons.invalidate(), u.tasks.invalidate(), u.stylings.invalidate(), u.project.dashboard.invalidate()]),
  Location: (u) => Promise.all([u.locations.invalidate(), u.structure.invalidate(), u.weather.invalidate()]),
  Prop: (u) => Promise.all([u.props.invalidate(), u.structure.invalidate()]),
  Equipment: (u) => Promise.all([u.equipment.invalidate(), u.structure.invalidate()]),
  Styling: (u) => u.stylings.invalidate(),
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

/** Untracked by the changelog → need their own (unfiltered) DELETE listener. */
const UNTRACKED_DELETE_TABLES = ["Comment", "BudgetItem", "ScheduleBlock"] as const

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

    // No projectId column — RLS (via ProductionDay) limits INSERT/UPDATE
    // delivery to the subscriber's own projects.
    channel.on("postgres_changes", { event: "INSERT", schema: "public", table: "ScheduleBlock" }, () =>
      queue.push("ScheduleBlock")
    )
    channel.on("postgres_changes", { event: "UPDATE", schema: "public", table: "ScheduleBlock" }, () =>
      queue.push("ScheduleBlock")
    )

    for (const table of UNTRACKED_DELETE_TABLES) {
      channel.on("postgres_changes", { event: "DELETE", schema: "public", table }, () => queue.push(table))
    }

    // Changelog feed: one row per tracked mutation (incl. deletes) with
    // the affected model in entityType.
    channel.on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "ChangeEntry", filter },
      (payload: RealtimePostgresChangesPayload<{ entityType?: string }>) => {
        queue.push("ChangeEntry")
        const entityType = "entityType" in payload.new ? payload.new.entityType : undefined
        if (entityType) queue.push(entityType)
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
