"use client"

import { useI18n } from "@/lib/i18n"
import { GREY } from "@/lib/theme"
import { isOverdue } from "@/components/tasks"

/**
 * A production day (stored as a UTC-midnight calendar date) that has fully
 * passed for the viewer — same calendar rule as overdue tasks.
 */
export function isPastDay(date: string | Date, now: Date = new Date()): boolean {
  return isOverdue(date, now)
}

/** Neutral "Past" marker for production days that already happened. */
export function PastBadge() {
  const { t } = useI18n()
  return (
    <span
      className="font-mono inline-flex items-center rounded-[2px] border px-1.5 py-0.5 text-[9px] uppercase tracking-[0.12em]"
      style={{ color: GREY, borderColor: GREY + "55" }}
    >
      {t("schedule.past")}
    </span>
  )
}
