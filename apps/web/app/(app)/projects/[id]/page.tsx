"use client"

import { use } from "react"
import Link from "next/link"
import { trpc } from "@/lib/trpc"
import { Card, SectionLabel, Avatar, MonoChip, QueryState } from "@/components/ui"
import { DATE_SHORT_UTC, useI18n } from "@/lib/i18n"
import { SMPTE } from "@/lib/theme"
import { ActivityText } from "@/components/activity"
import { localTodayKey } from "@/components/tasks"

function Stat({
  label, value, accent, footer,
}: { label: string; value: string | number; accent: string; footer?: React.ReactNode }) {
  return (
    <Card className="flex-1">
      <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-muted">{label}</p>
      <p className="font-display mt-2 text-3xl font-bold" style={{ color: accent }}>
        {value}
      </p>
      {footer ? <div className="mt-1.5 text-[11px]">{footer}</div> : null}
    </Card>
  )
}

/** Whole calendar days from the viewer's today to a UTC-midnight calendar date. */
function daysUntil(date: string | Date): number {
  const target = new Date(date).toISOString().slice(0, 10)
  return Math.round((Date.parse(target) - Date.parse(localTodayKey())) / 86_400_000)
}

export default function ProjectDashboard({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params)
  const dash = trpc.project.dashboard.useQuery({ projectId: id })
  const { t, tp, fmtDate } = useI18n()

  if (!dash.data) return <QueryState query={dash} />
  const d = dash.data
  const pct = d.totalShots ? Math.round((d.filmedShots / d.totalShots) * 100) : 0
  const daysToNext = d.nextDay ? daysUntil(d.nextDay.date) : null

  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="font-display mb-6 text-lg font-bold uppercase tracking-[0.15em]">{t("nav.dashboard")}</h1>

      <div className="mb-8 grid grid-cols-2 gap-4 md:flex md:flex-row">
        <Stat label={t("dash.shotsFilmed")} value={`${pct}%`} accent={SMPTE.green} />
        <Stat label={t("dash.totalShots")} value={d.totalShots} accent={SMPTE.blue} />
        <Stat label={t("dash.scenes")} value={d.scenes} accent={SMPTE.cyan} />
        <Stat label={t("dash.openTasks")} value={d.pendingTasks} accent={d.urgentTasks ? SMPTE.red : SMPTE.yellow} />
        <Stat
          label={t("dash.nextDay")}
          value={daysToNext === null ? "—" : daysToNext <= 0 ? t("dash.today") : tp("dash.inDays", daysToNext)}
          accent={SMPTE.white}
          footer={
            d.nextDay ? (
              <Link href={`/projects/${id}/schedule/${d.nextDay.id}`} className="text-smpte-cyan hover:underline">
                {fmtDate(d.nextDay.date, DATE_SHORT_UTC)} →
              </Link>
            ) : (
              <Link href={`/projects/${id}/schedule`} className="text-smpte-cyan hover:underline">
                {t("dash.planDay")} →
              </Link>
            )
          }
        />
      </div>

      <SectionLabel label={t("dash.recentActivity")} color={SMPTE.green} />
      <Card>
        {d.recentChanges.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted">{t("dash.noActivity")}</p>
        ) : (
          <ul className="divide-y divide-border-dim">
            {d.recentChanges.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-2.5">
                <Avatar name={c.user?.name ?? t("common.system")} />
                <span className="min-w-0 flex-1 truncate text-xs">
                  <ActivityText entry={c} projectId={id} />
                  {c.namedVersion ? <> <MonoChip color={SMPTE.white}>{c.namedVersion}</MonoChip></> : null}
                </span>
                <span className="font-mono shrink-0 text-[10px] text-muted">{fmtDate(c.timestamp)}</span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 text-right">
          <Link href={`/projects/${id}/changelog`} className="text-[11px] text-smpte-cyan hover:underline">
            {t("dash.fullChangelog")} →
          </Link>
        </div>
      </Card>
    </div>
  )
}
