"use client"

import { use, useState } from "react"
import { Pencil, Plus, Trash2, Camera } from "lucide-react"
import { trpc } from "@/lib/trpc"
import { parseApiError } from "@/lib/errors"
import {
  Button, Card, EmptyState, ErrorNote, Field, IconButton, Input, Modal, MonoChip, QueryState, Select, Avatar, revealOnHover, useConfirm,
} from "@/components/ui"
import { useI18n } from "@/lib/i18n"
import { SMPTE, enumLabel } from "@/lib/theme"

const TYPES = ["CAMERA", "LENS", "STEADICAM", "SLIDER", "DRONE", "LIGHTING", "SOUND", "GRIP", "OTHER"]
const EMPTY_FORM = { name: "", type: "CAMERA", brand: "", model: "", rentalSource: "", notes: "" }

export default function EquipmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id: projectId } = use(params)
  const utils = trpc.useUtils()
  const { t, tp } = useI18n()
  const confirm = useConfirm()
  const equipment = trpc.equipment.list.useQuery({ projectId })
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState(EMPTY_FORM)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)

  const invalidate = () => utils.equipment.list.invalidate({ projectId })
  const onError = (e: unknown) => setError(parseApiError(e))
  const closeForm = () => { setOpen(false); setEditingId(null); setFormError(null); setForm(EMPTY_FORM) }
  const formOpts = {
    onSuccess: () => { invalidate(); closeForm() },
    onError: (e: unknown) => setFormError(parseApiError(e)),
  }
  const create = trpc.equipment.create.useMutation(formOpts)
  const update = trpc.equipment.update.useMutation(formOpts)
  const saving = create.isPending || update.isPending
  const remove = trpc.equipment.delete.useMutation({ onSuccess: invalidate, onError })

  if (!equipment.data) return <QueryState query={equipment} />

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-lg font-bold uppercase tracking-[0.15em]">{t("nav.equipment")}</h1>
        <Button onClick={() => setOpen(true)}>
          <span className="flex items-center gap-1.5"><Plus size={12} aria-hidden="true" /> {t("equipment.add")}</span>
        </Button>
      </div>

      <ErrorNote message={error} />

      {!equipment.data.length ? (
        <EmptyState
          title={t("equipment.empty")}
          hint={t("equipment.emptyHint")}
          action={<Button onClick={() => setOpen(true)}>{t("equipment.submit")}</Button>}
        />
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {equipment.data.map((e) => (
            <Card key={e.id} className="group !p-4">
              <div className="mb-1.5 flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Camera size={13} aria-hidden="true" style={{ color: SMPTE.cyan }} />
                  <p className="font-display text-xs font-semibold">{e.name}</p>
                </div>
                <div className="flex items-center gap-2">
                  <MonoChip>{enumLabel(e.type)}</MonoChip>
                  <IconButton
                    label={t("equipment.edit", { name: e.name })}
                    className={revealOnHover}
                    onClick={() => {
                      setForm({
                        name: e.name,
                        type: e.type,
                        brand: e.brand ?? "",
                        model: e.model ?? "",
                        rentalSource: e.rentalSource ?? "",
                        notes: e.notes ?? "",
                      })
                      setEditingId(e.id)
                      setFormError(null)
                      setOpen(true)
                    }}
                  >
                    <Pencil size={12} aria-hidden="true" />
                  </IconButton>
                  <IconButton
                    label={t("equipment.delete", { name: e.name })}
                    className={`hover:!text-smpte-red ${revealOnHover}`}
                    onClick={async () => {
                      if (await confirm({ title: t("equipment.confirmDelete", { name: e.name }), message: t("confirm.irreversible") })) {
                        remove.mutate({ projectId, equipmentId: e.id })
                      }
                    }}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                  </IconButton>
                </div>
              </div>
              <p className="mb-2 text-[11px] text-muted">
                {[e.brand, e.model].filter(Boolean).join(" ") || "—"}
                {e.rentalSource ? ` · ${e.rentalSource}` : ""}
              </p>
              <div className="flex items-center justify-between">
                <div className="flex gap-1">
                  {e.assignedTo.map((a) => (
                    <Avatar key={a.crewId} name={a.crew.person.name} />
                  ))}
                </div>
                <span className="font-mono text-[10px] text-muted">{tp("count.shots", e._count.shotEquipment)}</span>
              </div>
              {e.notes ? <p className="mt-2 text-[10px] text-muted">{e.notes}</p> : null}
            </Card>
          ))}
        </div>
      )}

      <Modal
        title={editingId ? t("equipment.editTitle", { name: form.name || "—" }) : t("equipment.newTitle")}
        open={open}
        onClose={closeForm}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            const data = {
              name: form.name,
              type: form.type as never,
              brand: form.brand || null,
              model: form.model || null,
              rentalSource: form.rentalSource || null,
              notes: form.notes || null,
            }
            if (editingId) update.mutate({ projectId, equipmentId: editingId, data })
            else create.mutate({ projectId, ...data })
          }}
        >
          <Field label={t("field.name")}>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
          </Field>
          <Field label={t("field.type")}>
            <Select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
              {TYPES.map((ty) => <option key={ty} value={ty}>{enumLabel(ty)}</option>)}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("field.brand")}>
              <Input value={form.brand} onChange={(e) => setForm({ ...form, brand: e.target.value })} />
            </Field>
            <Field label={t("field.model")}>
              <Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
            </Field>
          </div>
          <Field label={t("equipment.rentalSource")}>
            <Input value={form.rentalSource} onChange={(e) => setForm({ ...form, rentalSource: e.target.value })} />
          </Field>
          <Field label={t("field.notes")}>
            <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </Field>
          <ErrorNote message={formError} />
          <Button type="submit" disabled={saving} className="w-full">
            {saving ? t("common.saving") : editingId ? t("common.saveChanges") : t("equipment.submit")}
          </Button>
        </form>
      </Modal>
    </div>
  )
}
