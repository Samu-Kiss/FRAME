"use client"

import { use, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Download, Pencil, Plus, Trash2 } from "lucide-react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import {
  Button, Card, ErrorNote, Field, IconButton, Input, Modal, MonoChip, QueryState, SectionLabel, Select, Avatar, Textarea,
  revealOnHover, useConfirm,
} from "@/components/ui"
import { PastBadge, isPastDay } from "@/components/past-badge"
import { DATE_LONG_UTC, useI18n } from "@/lib/i18n"
import { CommentThread } from "@/components/comments"
import { ExportReadyNote, exportPendingLabel, useExport } from "@/components/export"
import { BLOCK_STYLE, DAY_STATUS, SMPTE, enumLabel, toMins } from "@/lib/theme"
import { fromRichText } from "@/lib/richtext"

const BLOCK_TYPES = ["SETUP", "SHOOTING", "CATERING", "BREAK", "WARDROBE_CHANGE", "TRAVEL", "PICKUP", "WRAP", "OTHER"]
const DAY_STATUSES = Object.keys(DAY_STATUS)

type DayData = NonNullable<ReturnType<typeof useDay>["data"]>
type Block = DayData["scheduleBlocks"][number]

function useDay(projectId: string, dayId: string) {
  return trpc.productionDay.get.useQuery({ projectId, productionDayId: dayId })
}

export default function ProductionDayPage({ params }: { params: Promise<{ id: string; dayId: string }> }) {
  const { id: projectId, dayId } = use(params)
  const utils = trpc.useUtils()
  const { t, tp, fmtDate } = useI18n()
  const confirm = useConfirm()
  const day = useDay(projectId, dayId)
  const [error, setError] = useState<string | null>(null)
  const [blockModal, setBlockModal] = useState(false)
  const [editingBlock, setEditingBlock] = useState<Block | null>(null)
  const router = useRouter()

  const invalidate = () => utils.productionDay.get.invalidate({ projectId, productionDayId: dayId })
  const onError = (e: unknown) => setError(parseApiError(e))
  const updateDay = trpc.productionDay.update.useMutation({ onSuccess: invalidate, onError })
  const deleteBlock = trpc.productionDay.deleteBlock.useMutation({ onSuccess: invalidate, onError })
  const deleteDay = trpc.productionDay.delete.useMutation({
    onSuccess: () => {
      utils.productionDay.list.invalidate({ projectId })
      router.push(`/projects/${projectId}/schedule`)
    },
    onError,
  })
  const requestExport = useExport({ projectId, onError: setError })

  // Group parallel blocks — they render as side-by-side columns (§4.13)
  const grouped = useMemo(() => {
    const list = day.data?.scheduleBlocks ?? []
    const groups: Block[][] = []
    for (const block of list) {
      if (block.parallel && block.parallelGroupId) {
        const g = groups.find((grp) => grp[0]?.parallel && grp[0]?.parallelGroupId === block.parallelGroupId)
        if (g) { g.push(block); continue }
      }
      groups.push([block])
    }
    return groups
  }, [day.data])

  if (!day.data) return <QueryState query={day} />
  const d = day.data

  return (
    <div>
      <Link href={`/projects/${projectId}/schedule`} className="mb-4 inline-flex items-center gap-1.5 text-xs text-muted hover:text-text">
        <ArrowLeft size={12} aria-hidden="true" /> {t("nav.schedule")}
      </Link>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display flex flex-wrap items-center gap-3 text-lg font-bold uppercase tracking-[0.12em]">
            {fmtDate(d.date, DATE_LONG_UTC)}
            {isPastDay(d.date) ? <PastBadge /> : null}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <MonoChip color={SMPTE.yellow}>{t("schedule.generalCall")} {d.generalCallTime}</MonoChip>
            <select
              aria-label={t("schedule.dayStatus")}
              className="cursor-pointer rounded-[2px] border border-border bg-transparent px-1.5 py-1 text-[10px]"
              value={d.status}
              style={{ color: DAY_STATUS[d.status]?.color }}
              onChange={(e) => updateDay.mutate({ projectId, productionDayId: dayId, data: { status: e.target.value as never } })}
            >
              {DAY_STATUSES.map((s) => <option key={s} value={s}>{DAY_STATUS[s]!.label}</option>)}
            </select>
            <span className="text-[11px] text-muted">{d.locations.map((l) => l.location.name).join(" · ")}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="danger"
            disabled={deleteDay.isPending}
            onClick={async () => {
              const ok = await confirm({
                title: t("schedule.confirmDeleteDay", { date: fmtDate(d.date, DATE_LONG_UTC) }),
                message: t("schedule.confirmDeleteDayMsg", {
                  blocks: tp("count.blocks", d.scheduleBlocks.length),
                  calls: tp("count.calls", d.crewCalls.length + d.talentCalls.length),
                }),
              })
              if (ok) deleteDay.mutate({ projectId, productionDayId: dayId })
            }}
          >
            <span className="flex items-center gap-1.5"><Trash2 size={12} aria-hidden="true" /> {t("schedule.deleteDay")}</span>
          </Button>
          <Button variant="ghost" onClick={() => setBlockModal(true)}>
            <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("schedule.block")}</span>
          </Button>
          <Button
            disabled={requestExport.isPending}
            onClick={() => requestExport.mutate({ projectId, type: "CALL_SHEET", entityId: dayId, format: "pdf" })}
          >
            <span className="flex items-center gap-1.5">
              <Download size={12} aria-hidden="true" /> {requestExport.isPending ? exportPendingLabel(t("common.generating"), requestExport.progress) : t("schedule.callSheetPdf")}
            </span>
          </Button>
        </div>
      </div>

      <ErrorNote message={error} />
      <ExportReadyNote url={requestExport.readyUrl} onDismiss={requestExport.dismissReady} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        {/* Timeline */}
        <div className="xl:col-span-2">
          <SectionLabel label={t("schedule.timeline")} color={SMPTE.blue} />
          {grouped.length === 0 ? (
            <p className="rounded-md border border-dashed border-border py-10 text-center text-xs text-muted">
              {t("schedule.noBlocks")}
            </p>
          ) : (
            <div className="space-y-1.5">
              {grouped.map((group, gi) => {
                const first = group[0]!
                const dur = toMins(first.endTime) - toMins(first.startTime)
                return (
                  <div key={gi} className="flex gap-3">
                    <div className="font-mono w-12 shrink-0 pt-2 text-right text-[10px] leading-tight text-muted sm:w-20">
                      {first.startTime}
                      <br />
                      <span className="text-muted/80">{first.endTime}</span>
                    </div>
                    <div className="flex min-w-0 flex-1 gap-1.5">
                      {group.map((block) => {
                        const style = BLOCK_STYLE[block.type] ?? BLOCK_STYLE.OTHER!
                        return (
                          <div
                            key={block.id}
                            className="group min-w-0 flex-1 rounded-[3px] border px-3 py-2"
                            style={{
                              background: style.bg,
                              borderColor: style.border,
                              minHeight: Math.max(44, dur * 0.55),
                            }}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-medium" style={{ color: style.text }}>
                                {block.label}
                              </p>
                              <div className={`flex shrink-0 items-center gap-1 ${revealOnHover}`}>
                              <IconButton
                                label={t("schedule.editBlock", { name: block.label })}
                                onClick={() => setEditingBlock(block)}
                              >
                                <Pencil size={11} aria-hidden="true" />
                              </IconButton>
                              <IconButton
                                label={t("schedule.deleteBlock", { name: block.label })}
                                className="hover:!text-smpte-red"
                                onClick={async () => {
                                  if (await confirm({ title: t("schedule.confirmDeleteBlock", { name: block.label }), message: t("confirm.irreversible") })) {
                                    deleteBlock.mutate({ projectId, blockId: block.id })
                                  }
                                }}
                              >
                                <Trash2 size={11} aria-hidden="true" />
                              </IconButton>
                              </div>
                            </div>
                            <p className="mt-0.5 text-[10px] text-muted">
                              {enumLabel(block.type)}
                              {block.location ? ` · ${block.location.name}` : ""}
                            </p>
                            {block.shots.length ? (
                              <div className="mt-1.5 flex flex-wrap gap-1">
                                {block.shots.map((s) => (
                                  <MonoChip key={s.shot.id} color={SMPTE.cyan}>{s.shot.shotNumber}</MonoChip>
                                ))}
                              </div>
                            ) : null}
                            {block.notes ? <p className="mt-1 text-[10px] text-muted">{block.notes}</p> : null}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Calls */}
        <div className="space-y-6">
          <div>
            <SectionLabel label={t("schedule.crewCalls")} color={SMPTE.cyan} />
            <Card className="!p-0">
              {d.crewCalls.length === 0 ? (
                <p className="py-5 text-center text-[11px] text-muted">{t("schedule.noCrewCalls")}</p>
              ) : (
                <ul className="divide-y divide-border-dim">
                  {d.crewCalls.map((c) => (
                    <li key={c.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                      <span>{c.person ? `${c.person.name} — ${c.person.role}` : enumLabel(c.department ?? "")}</span>
                      <MonoChip color={SMPTE.yellow}>{c.callTime}</MonoChip>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          <div>
            <SectionLabel label={t("schedule.talent")} color={SMPTE.yellow} />
            <Card className="!p-0">
              {d.talentCalls.length === 0 ? (
                <p className="py-5 text-center text-[11px] text-muted">{t("schedule.noTalentCalls")}</p>
              ) : (
                <ul className="divide-y divide-border-dim">
                  {d.talentCalls.map((c) => (
                    <li key={c.id} className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <Avatar name={c.person.name} />
                        <span className="flex-1 text-xs">{c.person.name}</span>
                        <MonoChip color={SMPTE.yellow}>{c.callTime}</MonoChip>
                      </div>
                      <p className="font-mono mt-1.5 pl-7 text-[9px] uppercase tracking-wide text-muted">
                        {t("schedule.hmu")} {c.makeupCallTime ?? "—"} · {t("schedule.set")} {c.onSetTime ?? "—"} · {t("schedule.wrap")} {c.wrapTime ?? "—"}
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          {fromRichText(d.generalNotes) ? (
            <div>
              <SectionLabel label={t("field.notes")} color={SMPTE.white} />
              <Card>
                <p className="text-[11px] leading-relaxed text-muted">{fromRichText(d.generalNotes)}</p>
              </Card>
            </div>
          ) : null}
        </div>
      </div>

      <div className="mt-8 max-w-3xl">
        <CommentThread projectId={projectId} entityType="ProductionDay" entityId={dayId} />
      </div>

      <BlockModal
        projectId={projectId}
        dayId={dayId}
        open={blockModal || !!editingBlock}
        block={editingBlock}
        close={() => { setBlockModal(false); setEditingBlock(null) }}
        onDone={invalidate}
      />
    </div>
  )
}

const EMPTY_BLOCK = {
  startTime: "08:00", endTime: "09:00", type: "SHOOTING", label: "", parallel: false, parallelGroupId: "", notes: "",
}

/** Create a schedule block, or edit `block` when given. */
function BlockModal({
  projectId, dayId, open, block, close, onDone,
}: {
  projectId: string
  dayId: string
  open: boolean
  block: Block | null
  close: () => void
  onDone: () => void
}) {
  const { t } = useI18n()
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_BLOCK)
  useEffect(() => {
    if (!open) return
    setError(null)
    setForm(
      block
        ? {
            startTime: block.startTime,
            endTime: block.endTime,
            type: block.type,
            label: block.label,
            parallel: block.parallel,
            parallelGroupId: block.parallelGroupId ?? "",
            notes: block.notes ?? "",
          }
        : EMPTY_BLOCK
    )
  }, [open, block])
  const opts = {
    onSuccess: () => { onDone(); close(); setError(null) },
    onError: (e: unknown) => setError(parseApiError(e)),
  }
  const create = trpc.productionDay.createBlock.useMutation(opts)
  const update = trpc.productionDay.updateBlock.useMutation(opts)
  const pending = create.isPending || update.isPending

  return (
    <Modal
      title={block ? t("schedule.editBlock", { name: block.label }) : t("schedule.newBlockTitle")}
      open={open}
      onClose={close}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          const data = {
            startTime: form.startTime,
            endTime: form.endTime,
            type: form.type as never,
            label: form.label,
            parallel: form.parallel,
            parallelGroupId: form.parallel ? form.parallelGroupId || `grp-${form.startTime}` : null,
            notes: form.notes || null,
          }
          if (block) update.mutate({ projectId, blockId: block.id, data })
          else create.mutate({ projectId, productionDayId: dayId, ...data })
        }}
      >
        <Field label={t("field.label")}>
          <Input value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} required autoFocus placeholder={t("schedule.labelPlaceholder")} />
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t("schedule.start")}>
            <Input type="time" value={form.startTime} onChange={(e) => setForm({ ...form, startTime: e.target.value })} required />
          </Field>
          <Field label={t("schedule.end")}>
            <Input type="time" value={form.endTime} onChange={(e) => setForm({ ...form, endTime: e.target.value })} required />
          </Field>
          <Field label={t("field.type")}>
            <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {BLOCK_TYPES.map((bt) => <option key={bt} value={bt}>{enumLabel(bt)}</option>)}
            </Select>
          </Field>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={form.parallel} onChange={(e) => setForm({ ...form, parallel: e.target.checked })} />
          {t("schedule.parallel")}
        </label>
        {form.parallel ? (
          <Field label={t("schedule.parallelGroup")}>
            <Input
              value={form.parallelGroupId}
              onChange={(e) => setForm({ ...form, parallelGroupId: e.target.value })}
              placeholder={`grp-${form.startTime}`}
            />
          </Field>
        ) : null}
        <Field label={t("field.notes")}>
          <Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>
        <ErrorNote message={error} />
        <Button type="submit" disabled={pending} className="w-full">
          {pending ? t("common.saving") : block ? t("common.saveChanges") : t("schedule.addBlock")}
        </Button>
      </form>
    </Modal>
  )
}
