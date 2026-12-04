"use client"

import Link from "next/link"
import { DATE_SHORT_UTC, useI18n } from "@/lib/i18n"
import { SMPTE, enumLabel } from "@/lib/theme"

export const ACTION_COLOR: Record<string, string> = {
  CREATED: SMPTE.green,
  UPDATED: SMPTE.cyan,
  DELETED: SMPTE.red,
  RESTORED: SMPTE.cyan,
}

export interface ActivityEntry {
  action: string
  entityType: string
  user: { name: string } | null
  entity?: { label: string; path?: string; date?: string } | null
}

/** "Ana updated shot 1A-03 · Rooftop" — entity type translated, name linked when it has a page. */
export function ActivityText({ entry, projectId }: { entry: ActivityEntry; projectId: string }) {
  const { t, fmtDate } = useI18n()
  const who = entry.user?.name ?? t("common.system")
  const type = enumLabel(entry.entityType)
  const e = entry.entity
  const name = e ? (e.date ? fmtDate(e.date, DATE_SHORT_UTC) : e.label) : null
  const linkable = e?.path && entry.action !== "DELETED"

  return (
    <>
      <span className="font-medium text-text">{who}</span>{" "}
      <span style={{ color: ACTION_COLOR[entry.action] }}>{t(`action.${entry.action}`)}</span>{" "}
      <span className="text-muted">{type.toLocaleLowerCase()}</span>
      {name ? (
        <>
          {" "}
          {linkable ? (
            <Link href={`/projects/${projectId}${e!.path}`} className="text-text underline-offset-2 hover:underline">
              {name}
            </Link>
          ) : (
            <span className="text-text">{name}</span>
          )}
        </>
      ) : null}
    </>
  )
}
