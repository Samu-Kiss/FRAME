"use client"

import { use, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import {
  Button, EmptyState, ErrorNote, Field, IconButton, Input, Modal, MonoChip, QueryState, Select, revealOnHover, useConfirm,
} from "@/components/ui"
import { useI18n } from "@/lib/i18n"
import { PROP_STATUS, SMPTE, enumLabel } from "@/lib/theme"

const CATEGORIES = ["PROP", "SET_DRESSING", "VEHICLE", "FOOD", "WEAPON", "DOCUMENT", "TECH", "OTHER"]
const STATUSES = Object.keys(PROP_STATUS)
const SOURCES = ["OWN", "RENTED", "PURCHASED", "BORROWED"]

export default function PropsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const utils = trpc.useUtils()
  const { t, tp, fmtMoney } = useI18n()
  const confirm = useConfirm()
  const props = trpc.props.list.useQuery({ projectId })
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [fStatus, setFStatus] = useState("")
  const [form, setForm] = useState({ name: "", category: "PROP", quantity: "1", source: "", sourceName: "", cost: "" })

  const invalidate = () => utils.props.list.invalidate({ projectId })
  const onError = (e: unknown) => setError(parseApiError(e))
  const create = trpc.props.create.useMutation({
    onSuccess: () => { invalidate(); setOpen(false); setError(null); setForm({ name: "", category: "PROP", quantity: "1", source: "", sourceName: "", cost: "" }) },
    onError,
  })
  const update = trpc.props.update.useMutation({ onSuccess: invalidate, onError })
  const remove = trpc.props.delete.useMutation({ onSuccess: invalidate, onError })

  if (!props.data) return <QueryState query={props} />
  const rows = props.data.filter((p) => !fStatus || p.status === fStatus)

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">{t("nav.props")}</h1>
        <div className="flex items-center gap-2">
          <Select aria-label={t("filter.status")} value={fStatus} onChange={(e) => setFStatus(e.target.value)} className="!w-40">
            <option value="">{t("filter.allStatuses")}</option>
            {STATUSES.map((s) => <option key={s} value={s}>{PROP_STATUS[s]!.label}</option>)}
          </Select>
          <Button onClick={() => setOpen(true)}>
            <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("props.add")}</span>
          </Button>
        </div>
      </div>

      <ErrorNote message={error} />

      {!props.data.length ? (
        <EmptyState title={t("props.empty")} hint={t("props.emptyHint")} />
      ) : !rows.length ? (
        <EmptyState
          title={t("props.noMatch")}
          action={<Button variant="ghost" onClick={() => setFStatus("")}>{t("filter.clear")}</Button>}
        />
      ) : (
        <div className="overflow-x-auto rounded-md border border-border-dim bg-surface-2">
          <table className="w-full min-w-[720px] text-xs">
            <thead>
              <tr className="border-b border-border-dim text-left">
                {[t("props.col.prop"), t("props.col.category"), t("props.col.qty"), t("props.col.status"), t("props.col.source"), t("props.col.cost"), t("props.col.scenes")].map((h, i) => (
                  <th key={i} scope="col" className="font-mono px-4 py-2.5 text-[9px] font-medium uppercase tracking-[0.12em] text-muted">{h}</th>
                ))}
                <th scope="col"><span className="sr-only">{t("common.actions")}</span></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id} className="group border-b border-border-dim/60 hover:bg-surface">
                  <td className="px-4 py-2.5 font-medium">
                    {p.name}
                    {p._count.tasks > 0 ? <span className="font-mono ml-2 text-[9px] text-smpte-yellow">{tp("count.tasks", p._count.tasks)}</span> : null}
                  </td>
                  <td className="px-4 py-2.5 text-muted">{enumLabel(p.category)}</td>
                  <td className="font-mono px-4 py-2.5">{p.quantity}</td>
                  <td className="px-4 py-2.5">
                    <select
                      aria-label={t("props.statusOf", { name: p.name })}
                      className="cursor-pointer rounded-[2px] border border-transparent bg-transparent px-1 py-0.5 text-[11px] hover:border-border"
                      value={p.status}
                      style={{ color: PROP_STATUS[p.status]?.color }}
                      onChange={(e) => update.mutate({ projectId, propId: p.id, data: { status: e.target.value as never } })}
                    >
                      {STATUSES.map((s) => <option key={s} value={s}>{PROP_STATUS[s]!.label}</option>)}
                    </select>
                  </td>
                  <td className="px-4 py-2.5 text-muted">
                    {p.source ? `${enumLabel(p.source)}${p.sourceName ? ` — ${p.sourceName}` : ""}` : "—"}
                  </td>
                  <td className="font-mono px-4 py-2.5 text-muted">{p.cost != null ? fmtMoney(p.cost) : "—"}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {p.sceneProps.map((sp) => <MonoChip key={sp.scene.id} color={SMPTE.white}>{t("common.sceneShort")} {sp.scene.number}</MonoChip>)}
                    </div>
                  </td>
                  <td className="px-4 py-2.5">
                    <IconButton
                      label={t("props.delete", { name: p.name })}
                      className={`hover:!text-smpte-red ${revealOnHover}`}
                      onClick={async () => {
                        if (await confirm({ title: t("props.confirmDelete", { name: p.name }), message: t("confirm.irreversible") })) {
                          remove.mutate({ projectId, propId: p.id })
                        }
                      }}
                    >
                      <Trash2 size={12} />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal title={t("props.newTitle")} open={open} onClose={() => setOpen(false)}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            create.mutate({
              projectId,
              name: form.name,
              category: form.category as never,
              quantity: Number(form.quantity) || 1,
              source: (form.source || null) as never,
              sourceName: form.sourceName || null,
              cost: form.cost ? Number(form.cost) : null,
            })
          }}
        >
          <Field label={t("field.name")}>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("props.col.category")}>
              <Select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{enumLabel(c)}</option>)}
              </Select>
            </Field>
            <Field label={t("field.quantity")}>
              <Input type="number" min={0} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("props.col.source")}>
              <Select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
                <option value="">—</option>
                {SOURCES.map((s) => <option key={s} value={s}>{enumLabel(s)}</option>)}
              </Select>
            </Field>
            <Field label={t("props.sourceName")}>
              <Input value={form.sourceName} onChange={(e) => setForm({ ...form, sourceName: e.target.value })} />
            </Field>
          </div>
          <Field label={t("props.costOptional")}>
            <Input type="number" min={0} step="0.01" value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} />
          </Field>
          <ErrorNote message={error} />
          <Button type="submit" disabled={create.isPending} className="w-full">{t("props.submit")}</Button>
        </form>
      </Modal>
    </div>
  )
}
