"use client"

import { use, useState } from "react"
import Link from "next/link"
import { Plus, Calendar, MapPin, Download } from "lucide-react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import {
  Button, Card, EmptyState, ErrorNote, Field, Input, Modal, MonoChip, QueryState, StatusBadge,
} from "@/components/ui"
import { DATE_LONG_UTC, useI18n } from "@/lib/i18n"
import { DAY_STATUS, SMPTE } from "@/lib/theme"
import { ExportReadyNote, exportPendingLabel, useExport } from "@/components/export"

export default function SchedulePage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const utils = trpc.useUtils()
  const { t, tp, fmtDate } = useI18n()
  const days = trpc.productionDay.list.useQuery({ projectId })
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({ date: "", generalCallTime: "06:00" })

  const create = trpc.productionDay.create.useMutation({
    onSuccess: () => {
      utils.productionDay.list.invalidate({ projectId })
      setOpen(false)
      setError(null)
    },
    onError: (e) => setError(parseApiError(e)),
  })
  const requestExport = useExport({ projectId, onError: setError })

  if (!days.data) return <QueryState query={days} />

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">{t("nav.schedule")}</h1>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            disabled={requestExport.isPending}
            onClick={() => requestExport.mutate({ projectId, type: "PRODUCTION_SCHEDULE", format: "pdf" })}
          >
            <span className="flex items-center gap-1.5">
              <Download size={12} aria-hidden="true" /> {requestExport.isPending ? exportPendingLabel(t("common.generating"), requestExport.progress) : t("schedule.pdf")}
            </span>
          </Button>
          <Button onClick={() => setOpen(true)}>
            <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("schedule.day")}</span>
          </Button>
        </div>
      </div>

      <ErrorNote message={error} />
      <ExportReadyNote url={requestExport.readyUrl} onDismiss={requestExport.dismissReady} />

      {!days.data.length ? (
        <EmptyState title={t("schedule.empty")} hint={t("schedule.emptyHint")} />
      ) : (
        <div className="space-y-3">
          {days.data.map((d, i) => (
            <Link key={d.id} href={`/projects/${projectId}/schedule/${d.id}`} className="block">
              <Card className="flex flex-wrap items-center gap-4 transition-colors hover:border-muted">
                <div className="flex h-11 w-11 shrink-0 flex-col items-center justify-center rounded-[3px] border border-border bg-surface-2">
                  <span className="font-mono text-[9px] uppercase text-muted">{t("schedule.day")}</span>
                  <span className="font-display text-sm font-bold" style={{ color: SMPTE.blue }}>{i + 1}</span>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-display flex items-center gap-2 text-sm font-semibold">
                    <Calendar size={13} className="text-muted" aria-hidden="true" />
                    {fmtDate(d.date, DATE_LONG_UTC)}
                  </p>
                  <p className="mt-1 flex items-center gap-2 text-[11px] text-muted">
                    <MapPin size={11} aria-hidden="true" />
                    {d.locations.map((l) => l.location.name).join(" · ") || t("schedule.noLocations")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <MonoChip color={SMPTE.yellow}>{t("schedule.call")} {d.generalCallTime}</MonoChip>
                  <span className="font-mono text-[10px] text-muted">{tp("count.blocks", d._count.scheduleBlocks)}</span>
                  <StatusBadge status={DAY_STATUS[d.status]} />
                </div>
              </Card>
            </Link>
          ))}
        </div>
      )}

      <Modal title={t("schedule.newTitle")} open={open} onClose={() => setOpen(false)}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            create.mutate({ projectId, date: form.date, generalCallTime: form.generalCallTime })
          }}
        >
          <Field label={t("field.date")}>
            <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required autoFocus />
          </Field>
          <Field label={t("schedule.generalCallTime")}>
            <Input type="time" value={form.generalCallTime} onChange={(e) => setForm({ ...form, generalCallTime: e.target.value })} required />
          </Field>
          <ErrorNote message={error} />
          <Button type="submit" disabled={create.isPending} className="w-full">{t("schedule.createDay")}</Button>
        </form>
      </Modal>
    </div>
  )
}
