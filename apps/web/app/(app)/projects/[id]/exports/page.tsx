"use client"

import { use, useId, useState } from "react"
import { Download, FileText, Lock, Loader2 } from "lucide-react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import { DATE_SHORT_UTC, useDocumentTitle, useI18n } from "@/lib/i18n"
import { useProjectAccess } from "@/lib/permissions"
import { ExportProgress, ExportReadyNote, exportPendingLabel, useExportJobs, type ExportInput } from "@/components/export"
import { Card, EmptyState, ErrorNote, MonoChip, QueryState, SectionLabel } from "@/components/ui"
import { GREY, SMPTE } from "@/lib/theme"

type ExportType = ExportInput["type"]

interface ExportDef {
  type: ExportType
  formats: ("pdf" | "csv")[]
  needsDay?: boolean // requires selecting a production day
}

// Labels/descriptions: dict `exports.<TYPE>` / `exports.<TYPE>.desc`.
const EXPORTS: ExportDef[] = [
  { type: "CALL_SHEET", formats: ["pdf"], needsDay: true },
  { type: "SHOT_LIST", formats: ["pdf", "csv"] },
  { type: "SCRIPT", formats: ["pdf"] },
  { type: "PRODUCTION_SCHEDULE", formats: ["pdf"] },
  { type: "SCENE_BREAKDOWN", formats: ["pdf"] },
  { type: "STRIPBOARD", formats: ["pdf"] },
  { type: "TALENT_SCHEDULE", formats: ["pdf"] },
  { type: "PROPS_LIST", formats: ["pdf", "csv"] },
  { type: "EQUIPMENT_LIST", formats: ["pdf", "csv"] },
]

const STATUS_COLOR: Record<string, string> = {
  DONE: SMPTE.green,
  FAILED: SMPTE.red,
  QUEUED: SMPTE.yellow,
  PROCESSING: SMPTE.yellow,
}

export default function ExportsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const { t, fmtDate } = useI18n()
  useDocumentTitle(t("nav.exports"))
  const me = trpc.me.useQuery()
  const { planLimits } = useProjectAccess(projectId)
  const days = trpc.productionDay.list.useQuery({ projectId })
  const jobs = trpc.exports.list.useQuery(
    { projectId },
    {
      // Keep "Recent exports" fresh while a recent job is still queued/running
      // (queue mode); rows older than 15 min are treated as stale, not polled.
      refetchInterval: (q) =>
        q.state.data?.some(
          (j) =>
            (j.status === "QUEUED" || j.status === "PROCESSING") &&
            Date.now() - new Date(j.createdAt).getTime() < 15 * 60_000,
        )
          ? 3000
          : false,
    },
  )
  const [dayId, setDayId] = useState<string>("")
  const daySelectId = useId()

  // One job per export card: several can run at once; errors stay on their card.
  const exportJobs = useExportJobs({ projectId })

  if (!me.data) return <QueryState query={me} />

  // Export gates follow the project OWNER's plan (what the API enforces);
  // fall back to the viewer's plan until the project query is in.
  const allowedTypes = planLimits?.exports ?? me.data.limits.exports
  const isAllowed = (d: ExportDef) =>
    allowedTypes === "all" || (allowedTypes as readonly string[]).includes(d.type)
  const anyLocked = EXPORTS.some((d) => !isAllowed(d))

  const run = (d: ExportDef, format: "pdf" | "csv") => {
    if (d.needsDay && !dayId) return
    exportJobs.start(d.type, {
      projectId,
      type: d.type,
      format,
      entityId: d.needsDay ? dayId : undefined,
    })
  }

  const readyUrls = Object.entries(exportJobs.jobs).filter(([, j]) => j.readyUrl)

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">{t("nav.exports")}</h1>
        {anyLocked ? <MonoChip color={SMPTE.yellow}>{t("exports.upgrade")}</MonoChip> : null}
      </div>

      {readyUrls.map(([key, j]) => (
        <ExportReadyNote key={key} url={j.readyUrl} onDismiss={() => exportJobs.clear(key)} />
      ))}

      <div className="mb-6">
        <SectionLabel label={t("exports.callSheetDay")} color={SMPTE.blue} />
        <label htmlFor={daySelectId} className="sr-only">{t("exports.dayLabel")}</label>
        <select
          id={daySelectId}
          value={dayId}
          onChange={(e) => setDayId(e.target.value)}
          className="w-full max-w-md rounded-[3px] border border-border bg-surface-2 px-3 py-2 text-sm focus:border-smpte-cyan/60"
        >
          <option value="">{t("exports.selectDay")}</option>
          {(days.data ?? []).map((d, i) => (
            <option key={d.id} value={d.id}>
              {t("exports.dayOption", { n: i + 1, date: fmtDate(d.date, DATE_SHORT_UTC) })}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {EXPORTS.map((d) => {
          const allowed = isAllowed(d)
          const job = exportJobs.jobs[d.type]
          const label = t(`exports.${d.type}`)
          const needsDayFirst = d.needsDay && !dayId
          return (
            <Card key={d.type} className="flex flex-col">
              <div className="mb-1.5 flex items-center justify-between">
                <div className={`flex items-center gap-2 ${allowed ? "" : "opacity-60"}`}>
                  <FileText size={14} style={{ color: SMPTE.white }} aria-hidden="true" />
                  <h2 className="font-display text-xs font-bold">{label}</h2>
                </div>
                {!allowed ? <MonoChip color={SMPTE.yellow}>PRO</MonoChip> : null}
              </div>
              <p className="mb-3 flex-1 text-[11px] leading-relaxed text-muted">{t(`exports.${d.type}.desc`)}</p>
              {job?.error ? (
                <div className="mb-3">
                  <ErrorNote message={job.error} />
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                {allowed ? (
                  d.formats.map((fmt) => {
                    const running = job?.pending && job.input.format === fmt
                    return (
                      <button
                        key={fmt}
                        type="button"
                        disabled={job?.pending || needsDayFirst}
                        aria-label={t("exports.download", { name: label, format: fmt.toUpperCase() })}
                        title={needsDayFirst ? t("exports.pickDayFirst") : undefined}
                        onClick={() => run(d, fmt)}
                        className="font-display flex cursor-pointer items-center gap-1.5 rounded-[3px] border border-border px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-text transition-colors hover:border-muted disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {running ? (
                          <Loader2 size={11} className="animate-spin" aria-hidden="true" />
                        ) : (
                          <Download size={11} aria-hidden="true" />
                        )}
                        {running ? exportPendingLabel(fmt, job.progress) : fmt}
                      </button>
                    )
                  })
                ) : (
                  <span className="flex items-center gap-1.5 text-[10px] text-muted">
                    <Lock size={11} aria-hidden="true" /> {t("exports.proTeam")}
                  </span>
                )}
                {needsDayFirst && allowed ? (
                  <span className="text-[10px] text-muted">{t("exports.pickDayFirst")}</span>
                ) : null}
                {job?.pending ? <ExportProgress label={t("export.generatingName", { name: label })} progress={job.progress} /> : null}
              </div>
            </Card>
          )
        })}
      </div>

      <div className="mt-8">
        <SectionLabel label={t("exports.recent")} color={SMPTE.green} />
        {!jobs.data ? (
          <QueryState query={jobs} />
        ) : jobs.data.length ? (
          <Card className="!p-0">
            <ul className="divide-y divide-border-dim">
              {jobs.data.map((j) => (
                <li key={j.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-xs">
                  <MonoChip color={STATUS_COLOR[j.status] ?? GREY}>{t(`exportStatus.${j.status}`)}</MonoChip>
                  <span className="min-w-0 flex-1">
                    {t(`exports.${j.type}`)}
                    {j.status === "FAILED" ? (
                      <span className="mt-0.5 block text-[10px] text-smpte-red">
                        {parseApiError(new Error(j.error ?? "EXPORT_FAILED"))}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-muted">{j.user.name}</span>
                  <span className="font-mono text-[10px] text-muted">{fmtDate(j.createdAt)}</span>
                  {j.fileUrl && j.status === "DONE" ? (
                    <a
                      href={j.fileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-smpte-cyan hover:underline"
                      aria-label={t("exports.openNamed", { name: t(`exports.${j.type}`) })}
                    >
                      {t("export.openFile")}
                    </a>
                  ) : null}
                </li>
              ))}
            </ul>
          </Card>
        ) : (
          <EmptyState title={t("exports.empty")} hint={t("exports.emptyHint")} />
        )}
      </div>
    </div>
  )
}
